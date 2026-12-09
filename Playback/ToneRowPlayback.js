// ToneRowPlayback.js - Enhanced Tone Row Playback Module
// Handles polyrhythmic audio playback with layer control, ADSR, and effects

class ToneRowPlayback {
    constructor() {
        // Playback state
        this.isPlaying = false;
        this.audioContext = null;
        this.masterGain = null;
        this.limiter = null;
        
        // Defaults
        this.cycleDuration = 10.0; // seconds
        this.cycleDurationLimits = { min: 0.1, max: 6000 };
        this.fundamentalFreq = 110;
        this.fundamentalLimits = { min: 55, max: 880 };
        this.filterLimits = { min: 20, max: 20000 };
        this.maxFrequencyHz = 3520; // Five octaves above A110
        this.highFreqAttenMinGain = 0.58; // gain floor at maxFrequencyHz
        this.masterVolumeDb = -12;
        this.lastUpdateTime = 0;
        this.tempo = 1.0;
        
        // Data
        this.spacesPlot = [];
        this.spacesPlotByLayer = [[], [], [], []];
        this.currentRhythms = [1, 1, 1, 1];
        this.toneRowData = [];
        this.toneRowDataByLayer = [];
        this.layerEvents = [[], [], [], []];

        // Tick-based scheduler
        this.ticksPerSecond = 960; // PPQ-equivalent; 960 ticks/sec with cycleDuration control
        this.scheduleIntervalMs = 30;
        this.scheduleLookaheadMs = 150;
        this.transportStartTime = 0;
        this.transportStartTick = 0;
        this.lastScheduledTickAbs = 0;
        this.cycleTicks = 0;
        this.secondsPerTick = 0;
        this.schedulerTimer = null;
        this.pendingTempoCleanup = false;
        this.pendingBridgeHold = false;
        this.pendingBridgeReleaseTicks = [null, null, null, null];
        this.bridgeVoices = [null, null, null, null];
        this.lastNoteByLayer = [null, null, null, null];
        this.lastNoteTickAbs = [null, null, null, null];
        this.lastNotePulseTicks = [null, null, null, null];
        this.pendingBridgeSustain = false;
        
        // Audio routing
        this.layerNodes = [];
        this.activeVoices = new Set(); // voice handles still sounding (shared library, or the bare-oscillator fallback)
        this.scheduledEvents = [];
        this.activeLayerVoices = [null, null, null, null];
        this.legatoEnabled = false;

        // Global filters
        this.globalHighpassFilter = null;
        this.globalLowpassFilter = null;
        this.globalFilterSettings = {
            highpass: 20,
            lowpass: 20000
        };
        
        // Layer states (now with individual filters)
        this.layerStates = {
            a: this.createDefaultLayerState(),
            b: this.createDefaultLayerState(),
            c: this.createDefaultLayerState(),
            d: this.createDefaultLayerState()
        };
        
        // Solo/Mute system
        this.soloLayer = null;
        this.mutedLayers = new Set();
        
        // Current layer tab
        this.currentLayer = 'a';

        // UI modules
        this.layerControlsUI = new LayerControlsUI(this);
        this.playbackMainUI = new PlaybackMainUI(this);
        this.scaleSelectionUI = new ScaleSelectionUI(this);
        this.consonanceFamiliesUI = new ConsonanceFamiliesUI(this);

        // Core modules
        this.audioEngine = new AudioEngine(this);
        this.scheduler = new Scheduler(this);
        
        // Scale note selection system
        this.selectedNotes = new Set(); // Set of selected ratio fractions
        this.availableRatios = []; // Current scale ratios from LRCModule
        this.noteToSpacesMapping = new Map(); // Maps ratio fractions to spaces plot indices

        // Consonance family playback state
        this.familyDisplayState = {
            currentPage: 0,
            itemsPerPage: 10,
            sortBy: 'size', // 'avgDeviation' or 'size'
            sortOrder: 'desc' // 'asc' or 'desc'
        };
        this.activeFamilySelection = null; // Tracks currently highlighted family selection
        
        this.setupEventListeners();
        console.log('Tone Row Playback initialized');
    }

    createDefaultLayerState() {
        return {
            volume: -12, // dB
            sound: 'sine', // a shared voice library sound (Audio/voices); older states carry `waveform` instead
            adsr: {
                attack: 0.001,
                decay: 0.2,
                sustain: 0.7,
                release: 0.3
            },
            // Individual layer filters
            filters: {
                highpass: 20,
                lowpass: 20000
            }
        };
    }

    // ====================================
    // AUDIO CONTEXT SETUP
    // ====================================

    async initAudioContext() {
        await this.audioEngine.initAudioContext();
    }

    // ====================================
    // EVENT LISTENERS
    // ====================================

    setupEventListeners() {
        // Generate all HTML first
        setTimeout(() => {
            this.playbackMainUI.generatePlaybackHTML();
            this.playbackMainUI.setupMasterControls();
            this.setupLayerTabs();
            this.showLayerControls('a');
            this.syncFromModuleState();
        }, 100);
        
        // Listen for data updates
        window.addEventListener('rhythmGenerated', (e) => {
            this.updateData(e.detail);
        });

        // Listen for Interconsonance analysis completion
        window.addEventListener('interconsonanceAnalysisComplete', (e) => {
            // Reset pagination state for new analysis
            this.familyDisplayState.currentPage = 0;
            this.updateInterconsonanceFamilies();
        });
    }

    syncFromModuleState() {
        const currentData = window.lrcModule?.getCurrentData?.();
        if (!currentData?.spacesPlot?.length) {
            return false;
        }

        this.updateData(currentData);
        return true;
    }

    setupMasterControls() {
        this.playbackMainUI.setupMasterControls();
    }

    setupLayerTabs() {
        this.layerControlsUI.setupLayerTabs();
    }

    // ====================================
    // LAYER CONTROL UI
    // ====================================

    showLayerControls(layer) {
        this.layerControlsUI.showLayerControls(layer);
    }

    generatePlaybackHTML() {
        this.playbackMainUI.generatePlaybackHTML();
    }


    // ====================================
    // SOLO/MUTE SYSTEM
    // ====================================

    toggleSolo(layer) {
        if (this.soloLayer === layer) {
            // Turn off solo
            this.soloLayer = null;
        } else {
            // Solo this layer
            this.soloLayer = layer;
        }
        
        this.updateSoloMuteStates();
        this.updateSoloMuteButtons();
        this.enforceMinCycleDuration();
        console.log(`Solo state: ${this.soloLayer || 'none'}`);
    }

    toggleMute(layer) {
        if (this.mutedLayers.has(layer)) {
            this.mutedLayers.delete(layer);
        } else {
            this.mutedLayers.add(layer);
        }
        
        this.updateSoloMuteStates();
        this.updateSoloMuteButtons();
        this.enforceMinCycleDuration();
        console.log(`Muted layers: [${Array.from(this.mutedLayers).join(', ')}]`);
    }

    updateSoloMuteStates() {
        ['a', 'b', 'c', 'd'].forEach((layer, index) => {
            if (this.layerNodes[index]) {
                const shouldBeMuted = this.mutedLayers.has(layer) || 
                                      (this.soloLayer && this.soloLayer !== layer);
                
                const targetVolume = shouldBeMuted ? 
                    0 : // Complete silence for muted/non-solo layers
                    this.dbToLinear(this.layerStates[layer].volume);
                
                if (this.audioContext && this.layerNodes[index].gain) {
                    this.layerNodes[index].gain.gain.setTargetAtTime(
                        targetVolume,
                        this.audioContext.currentTime,
                        0.05
                    );
                }

                if (shouldBeMuted) {
                    window.lrcMidiOut?.releaseLayerNotes?.(index);
                }
            }
        });
    }

    updateSoloMuteButtons() {
        ['a', 'b', 'c', 'd'].forEach(layer => {
            const soloBtn = document.getElementById(`solo-${layer}`);
            const muteBtn = document.getElementById(`mute-${layer}`);
            
            if (soloBtn) {
                soloBtn.classList.toggle('active', this.soloLayer === layer);
            }
            
            if (muteBtn) {
                muteBtn.classList.toggle('active', this.mutedLayers.has(layer));
            }
        });
    }

    // ====================================
    // PARAMETER UPDATES
    // ====================================

    updateTempo(rawValue, options = {}) {
        const { syncInput = true } = options;
        const previousTempo = this.cycleDuration;
        const numericValue = Number.isFinite(rawValue) ? rawValue : previousTempo;
        const { min, max } = this.cycleDurationLimits || { min: 0.1, max: 6000 };
        const safeMin = this.getSafeMinCycleDuration(min);
        const clampedTempo = Math.min(max, Math.max(safeMin, numericValue));

        this.syncCycleDurationInputMin(safeMin);

        if (syncInput) {
            const cycleDurationInput = document.getElementById('cycle-duration');
            if (cycleDurationInput) {
                const displayValue = clampedTempo.toString();
                if (cycleDurationInput.value !== displayValue) {
                    cycleDurationInput.value = displayValue;
                }
            }
        }

        if (clampedTempo !== previousTempo) {
            console.log(`⏰ Tempo updated: ${clampedTempo}s cycle duration (realtime)`);
            this.cycleDuration = clampedTempo;
            this.handleCycleDurationChange(clampedTempo);

            // Notify visuals
            if (window.lrcVisuals) {
                window.lrcVisuals.setCycleDuration(this.cycleDuration);
            }
        }
    }

    /**
     * Calculate the safe minimum cycle duration based on current rhythm complexity.
     * Ensures notes don't fire faster than ~10ms apart to prevent dangerous audio artifacts.
     * When Scale Selection is active (some notes deselected), falls back to absolute minimum
     * to allow faster playback of smaller subsets.
     * @param {number} absoluteMin - The absolute minimum from cycleDurationLimits
     * @returns {number} - The safe minimum cycle duration in seconds
     */
    getSafeMinCycleDuration(absoluteMin = 0.1) {
        // If user has deselected any notes, allow the absolute minimum (loophole for subsets)
        const allNotesSelected = this.selectedNotes.size === 0 ||
            this.selectedNotes.size === this.availableRatios.length;
        if (!allNotesSelected) {
            return absoluteMin;
        }

        // Full scale: enforce dynamic minimum based on fastest audible layer
        const minNoteInterval = 0.01; // 10ms minimum between notes
        const layerKeys = ['a', 'b', 'c', 'd'];
        let audibleIndices = [];

        if (this.soloLayer) {
            const soloIndex = layerKeys.indexOf(this.soloLayer);
            if (soloIndex >= 0) {
                audibleIndices = [soloIndex];
            }
        } else {
            audibleIndices = layerKeys
                .map((layer, index) => (this.mutedLayers.has(layer) ? null : index))
                .filter((index) => index !== null);
        }

        if (audibleIndices.length === 0) {
            audibleIndices = [0];
        }

        const fastestLayer = Math.max(
            1,
            ...audibleIndices.map((index) => this.currentRhythms[index] || 1)
        );
        const safeMin = fastestLayer * minNoteInterval;
        return Math.max(absoluteMin, safeMin);
    }

    /**
     * Enforce the safe minimum cycle duration when rhythm data changes.
     * Updates the input field and internal value if current duration is too low.
     */
    enforceMinCycleDuration() {
        const { min } = this.cycleDurationLimits || { min: 0.1 };
        const safeMin = this.getSafeMinCycleDuration(min);
        this.syncCycleDurationInputMin(safeMin);
        if (this.cycleDuration < safeMin) {
            console.log(`⚠️ Cycle duration ${this.cycleDuration}s below safe minimum ${safeMin}s for this rhythm, adjusting...`);
            this.updateTempo(safeMin);
        }
    }

    syncCycleDurationInputMin(safeMin) {
        if (!Number.isFinite(safeMin)) return;
        const cycleDurationInput = document.getElementById('cycle-duration');
        if (cycleDurationInput) {
            const minValue = safeMin.toString();
            if (cycleDurationInput.min !== minValue) {
                cycleDurationInput.min = minValue;
            }
        }
    }


    clampFilterFrequency(value) {
        const { min, max } = this.filterLimits || { min: 20, max: 20000 };
        return Math.min(max, Math.max(min, value));
    }

    getHighFrequencyAttenuation(frequencyHz) {
        if (!Number.isFinite(frequencyHz) || frequencyHz <= 0) return 1;
        const maxFrequency = Number(this.maxFrequencyHz);
        if (!Number.isFinite(maxFrequency) || maxFrequency <= 0) return 1;

        const kneeStart = maxFrequency / 2;
        if (frequencyHz <= kneeStart) return 1;

        const denominator = Math.max(1e-9, maxFrequency - kneeStart);
        const t = Math.max(0, Math.min(1, (frequencyHz - kneeStart) / denominator));
        const smooth = t * t * (3 - 2 * t); // smoothstep
        const minGain = Math.max(0, Math.min(1, this.highFreqAttenMinGain));

        return 1 - (1 - minGain) * smooth;
    }

    setGlobalHighpass(rawValue, options = {}) {
        const { syncInput = true } = options;
        const numericValue = Number.isFinite(rawValue) ? rawValue : this.globalFilterSettings.highpass;
        const clampedValue = this.clampFilterFrequency(numericValue);

        this.globalFilterSettings.highpass = clampedValue;

        if (syncInput) {
            const input = document.getElementById('global-hipass-freq');
            if (input && input.value !== clampedValue.toString()) {
                input.value = clampedValue;
            }
        }

        this.updateGlobalHighpassFilter(clampedValue);
    }

    setGlobalLowpass(rawValue, options = {}) {
        const { syncInput = true } = options;
        const numericValue = Number.isFinite(rawValue) ? rawValue : this.globalFilterSettings.lowpass;
        const clampedValue = this.clampFilterFrequency(numericValue);

        this.globalFilterSettings.lowpass = clampedValue;

        if (syncInput) {
            const input = document.getElementById('global-lopass-freq');
            if (input && input.value !== clampedValue.toString()) {
                input.value = clampedValue;
            }
        }

        this.updateGlobalLowpassFilter(clampedValue);
    }

    setLayerHighpass(layer, rawValue, options = {}) {
        const state = this.layerStates[layer];
        if (!state) return;

        const { syncInput = true } = options;
        const numericValue = Number.isFinite(rawValue) ? rawValue : state.filters.highpass;
        const clampedValue = this.clampFilterFrequency(numericValue);

        state.filters.highpass = clampedValue;

        if (syncInput) {
            const input = document.getElementById(`layer-hipass-${layer}`);
            if (input && input.value !== clampedValue.toString()) {
                input.value = clampedValue;
            }
        }

        this.updateLayerHighpassFilter(layer, clampedValue);
    }

    setLayerLowpass(layer, rawValue, options = {}) {
        const state = this.layerStates[layer];
        if (!state) return;

        const { syncInput = true } = options;
        const numericValue = Number.isFinite(rawValue) ? rawValue : state.filters.lowpass;
        const clampedValue = this.clampFilterFrequency(numericValue);

        state.filters.lowpass = clampedValue;

        if (syncInput) {
            const input = document.getElementById(`layer-lopass-${layer}`);
            if (input && input.value !== clampedValue.toString()) {
                input.value = clampedValue;
            }
        }

        this.updateLayerLowpassFilter(layer, clampedValue);
    }

    updateFundamentalFreq(rawValue, options = {}) {
        const { syncInput = true, glideSec = 0.05 } = options;
        const previousFreq = this.fundamentalFreq;
        const numericValue = Number.isFinite(rawValue) ? rawValue : previousFreq;
        const { min, max } = this.fundamentalLimits;
        const clampedValue = Math.min(max, Math.max(min, numericValue));

        this.fundamentalFreq = clampedValue;

        if (syncInput) {
            const freqInput = document.getElementById('fundamental-freq');
            if (freqInput) {
                const clampedString = clampedValue.toString();
                if (freqInput.value !== clampedString) {
                    freqInput.value = clampedString;
                }
            }
        }

        if (clampedValue !== previousFreq) {
            console.log(`🎼 Fundamental frequency updated: ${clampedValue}Hz (cap: ${this.maxFrequencyHz}Hz)`);
            this.handleFundamentalChange(glideSec);
        }
    }

    updateMasterVolume(dbValue) {
        this.audioEngine.updateMasterVolume(dbValue);
    }

    updateLayerVolume(layer, dbValue) {
        const shouldBeMuted = this.mutedLayers.has(layer) || 
                              (this.soloLayer && this.soloLayer !== layer);
        if (!shouldBeMuted) {
            this.audioEngine.updateLayerVolume(layer, dbValue);
        }
    }

    updateGlobalHighpassFilter(frequency) {
        this.audioEngine.setGlobalHighpassFrequency(frequency);
    }

    updateGlobalLowpassFilter(frequency) {
        this.audioEngine.setGlobalLowpassFrequency(frequency);
    }

    updateLayerHighpassFilter(layer, frequency) {
        this.audioEngine.updateLayerHighpassFilter(layer, frequency);
    }

    updateLayerLowpassFilter(layer, frequency) {
        this.audioEngine.updateLayerLowpassFilter(layer, frequency);
    }

    // ====================================
    // COLLAPSIBLE SECTIONS & SCALE CONTROLS
    // ====================================

    setupCollapsibleSections() {
        this.playbackMainUI.setupCollapsibleSections();
    }

    setupScaleControls() {
        this.scaleSelectionUI.setupScaleControls();
    }

    selectAllNotes() {
        this.scaleSelectionUI.selectAllNotes();
    }

    selectNoNotes() {
        this.scaleSelectionUI.selectNoNotes();
    }

    toggleNoteSelection(ratioFraction) {
        this.scaleSelectionUI.toggleNoteSelection(ratioFraction);
    }

    updateSelectedNotesCount() {
        this.scaleSelectionUI.updateSelectedNotesCount();
    }

    applyRealtimeNoteChanges() {
        this.scaleSelectionUI.applyRealtimeNoteChanges();
    }

    dispatchSelectedNotesEvent() {
        this.scaleSelectionUI.dispatchSelectedNotesEvent();
    }

    getRatioFractionFromFrequency(frequency) {
        return this.scaleSelectionUI.getRatioFractionFromFrequency(frequency);
    }

    isNoteMutedBySelection(globalSpacesIndex) {
        return this.scaleSelectionUI.isNoteMutedBySelection(globalSpacesIndex);
    }

    updateScaleDisplay(containerId = 'scale-chart-container') {
        this.scaleSelectionUI.updateScaleDisplay(containerId);
    }

    updateLinearPlotVisibility() {
        this.scaleSelectionUI.updateLinearPlotVisibility();
    }

    // ====================================
    // DATA MANAGEMENT
    // ====================================

    updateData(data) {
        this.spacesPlot = data.spacesPlot || [];
        this.spacesPlotByLayer = data.spacesPlotByLayer || [[], [], [], []];
        this.currentRhythms = data.rhythms || [1, 1, 1, 1];

        // Re-validate cycle duration against new rhythm's safe minimum
        this.enforceMinCycleDuration();

        // Reset family display state for new rhythm
        this.familyDisplayState = {
            currentPage: 0,
            itemsPerPage: 10,
            sortBy: 'size',
            sortOrder: 'desc'
        };
        this.clearActiveFamilySelection();
        
        // Update scale data from LRCModule
        if (window.lrcModule && window.lrcModule.currentRatios) {
            this.availableRatios = window.lrcModule.currentRatios;
            this.noteToSpacesMapping = window.lrcModule.currentSpacesMapping || new Map();
            this.selectAllNotes(); // Default behavior: select all notes
            this.updateScaleDisplay();
            this.updateInterconsonanceFamilies();
            
            // (the first five only: this used to join every index list of the row before slicing)
            console.log(`🗺️ Loaded spaces mapping for ${this.noteToSpacesMapping.size} unique ratios:`,
                Array.from(this.noteToSpacesMapping.entries()).slice(0, 5).map(([fraction, indices]) =>
                    `${fraction}: [${indices.slice(0, 20).join(',')}${indices.length > 20 ? ',…' : ''}]`));
        }
        
        this.generateToneRowData();
        
        console.log('Enhanced playback data updated:', {
            spacesLength: this.spacesPlot.length,
            layerLengths: this.spacesPlotByLayer.map(layer => layer.length),
            rhythms: this.currentRhythms,
            ratiosCount: this.availableRatios.length,
            selectedNotes: this.selectedNotes.size
        });
    }

    // buildNoteToSpacesMapping() method removed - now using direct mapping from LRCModule

    updateInterconsonanceFamilies(containerId = 'consonance-families-container', controlsId = 'families-controls-playback') {
        this.consonanceFamiliesUI.updateInterconsonanceFamilies(containerId, controlsId);
    }

    selectConsonanceFamily(familyIndex) {
        this.consonanceFamiliesUI.selectConsonanceFamily(familyIndex);
    }

    setActiveFamilySelection(family, index) {
        this.consonanceFamiliesUI.setActiveFamilySelection(family, index);
    }

    clearActiveFamilySelection() {
        this.consonanceFamiliesUI.clearActiveFamilySelection();
    }

    getFamilyKey(family) {
        return this.consonanceFamiliesUI.getFamilyKey(family);
    }

    updateFamilyHighlight(containerId = 'consonance-families-container') {
        this.consonanceFamiliesUI.updateFamilyHighlight(containerId);
    }

    checkActiveFamilyIntegrity() {
        this.consonanceFamiliesUI.checkActiveFamilyIntegrity();
    }

    generateToneRowData() {
        if (!this.spacesPlot.length) {
            // an empty row (a calculator-only rhythm, SCALING ORDER step 5): no notes, not the last rhythm's
            this.baseToneRowDataByLayer = [[], [], [], []];
            this.toneRowDataByLayer = [[], [], [], []];
            return;
        }
        
        const maxFrequency = this.maxFrequencyHz;
        
        // Use the global fundamental from the full spaces plot for all layers. A loop, not Math.max(...): the
        // spread overflowed the stack past ~120k onsets and left the previous rhythm's notes (SCALING ORDER step 2).
        let globalFundamental = this.spacesPlot[0];
        for (let i = 1; i < this.spacesPlot.length; i++) if (this.spacesPlot[i] > globalFundamental) globalFundamental = this.spacesPlot[i];

        // Step 2: the first index of each space value, once — what spacesPlot.indexOf(space) gave per note (O(N²)).
        // (globalSpacesIndex keeps that first-occurrence meaning: equal spaces are the same ratio.)
        const firstIndexOfSpace = new Map();
        for (let i = 0; i < this.spacesPlot.length; i++) {
            if (!firstIndexOfSpace.has(this.spacesPlot[i])) firstIndexOfSpace.set(this.spacesPlot[i], i);
        }
        
        // Create a set of muted spaces plot indices based on note selection
        const mutedSpacesIndices = new Set();
        
        if (this.selectedNotes.size > 0) {
            // Find all spaces plot indices that correspond to deselected ratios
            this.availableRatios.forEach(ratioObj => {
                if (!this.selectedNotes.has(ratioObj.fraction)) {
                    // This ratio is deselected, so mute all its spaces plot positions
                    const spacesIndices = this.noteToSpacesMapping.get(ratioObj.fraction) || [];
                    spacesIndices.forEach(index => {
                        mutedSpacesIndices.add(index);
                    });
                }
            });
        }
        
        // Generate base tone row data by layer (without user selection muting)
        this.baseToneRowDataByLayer = this.spacesPlotByLayer.map((layerSpaces, layerIndex) => {
            if (layerSpaces.length === 0) return [];
            
            return layerSpaces
                .map((space, layerSpaceIndex) => {
                    const ratio = globalFundamental / space;
                    const frequency = this.fundamentalFreq * ratio;
                    
                    // Find the corresponding global spaces plot index for this layer space
                    const found = firstIndexOfSpace.get(space);
                    const globalSpacesIndex = found === undefined ? -1 : found;
                    
                    // Only check frequency limits for base muting (not user selection)
                    const isMutedByFrequency = frequency > maxFrequency;
                    
                    return {
                        index: layerSpaceIndex,
                        globalSpacesIndex: globalSpacesIndex,
                        spaceValue: space,
                        ratio: ratio,
                        frequency: frequency,
                        isMutedByFrequency: isMutedByFrequency
                    };
                });
        });
        
        // Create dynamic tone row data that includes current user selection state
        this.toneRowDataByLayer = this.baseToneRowDataByLayer.map(layerData => 
            layerData.map(noteData => ({
                ...noteData,
                isMuted: noteData.isMutedByFrequency || this.isNoteMutedBySelection(noteData.globalSpacesIndex)
            }))
        );
        
        // Log muting statistics for debugging
        const totalNotes = this.toneRowDataByLayer.reduce((sum, layer) => sum + layer.length, 0);
        const mutedNotes = this.toneRowDataByLayer.reduce((sum, layer) => sum + layer.filter(note => note.isMuted).length, 0);
        const mutedBySelection = this.toneRowDataByLayer.reduce((sum, layer) => sum + layer.filter(note => mutedSpacesIndices.has(note.globalSpacesIndex)).length, 0);
        console.log(`🎵 Generated tone row data: ${totalNotes} total, ${mutedNotes} muted (${mutedBySelection} by selection), ${totalNotes - mutedNotes} audible`);
        console.log(`🔇 Muted spaces indices:`, Array.from(mutedSpacesIndices).sort((a, b) => a - b));
    }

    recalcFrequencies() {
        const maxFreq = this.maxFrequencyHz;
        this.baseToneRowDataByLayer.forEach(layerData => {
            layerData.forEach(noteData => {
                noteData.frequency = this.fundamentalFreq * noteData.ratio;
                noteData.isMutedByFrequency = noteData.frequency > maxFreq;
            });
        });
        this.toneRowDataByLayer.forEach(layerData => {
            layerData.forEach(noteData => {
                noteData.frequency = this.fundamentalFreq * noteData.ratio;
                noteData.isMutedByFrequency = noteData.frequency > maxFreq;
                noteData.isMuted = noteData.isMutedByFrequency || this.isNoteMutedBySelection(noteData.globalSpacesIndex);
            });
        });
        // layerEvents may reference older noteData objects (e.g. after
        // generateToneRowData rebuilt toneRowDataByLayer without a
        // subsequent prepareLayerEvents call). Update those too so the
        // scheduler always uses the current fundamental.
        this.layerEvents.forEach(events => {
            events.forEach(evt => {
                if (evt.noteData?.ratio) {
                    evt.noteData.frequency = this.fundamentalFreq * evt.noteData.ratio;
                    evt.noteData.isMutedByFrequency = evt.noteData.frequency > maxFreq;
                }
            });
        });
    }

    handleFundamentalChange(glideTime = 0.05) {
        if (!this.baseToneRowDataByLayer || !this.toneRowDataByLayer) return;
        this.recalcFrequencies();

        window.lrcMidiOut?.handleFundamentalRetune?.(glideTime);

        if (!this.audioContext || !this.isPlaying) return;
        const now = this.audioContext.currentTime;
        const duration = Math.max(0, Number(glideTime) || 0);

        for (let i = 0; i < 4; i++) {
            const voice = this.activeLayerVoices[i];
            if (voice?.handle && voice.noteData?.ratio) {
                const newFreq = this.fundamentalFreq * voice.noteData.ratio;
                voice.noteData.frequency = newFreq;
                voice.handle.setFrequency(newFreq, now, duration);
            }

            const bridge = this.bridgeVoices[i];
            if (bridge?.handle && bridge.ratio) {
                const newFreq = this.fundamentalFreq * bridge.ratio;
                bridge.handle.setFrequency(newFreq, now, duration);
            }
        }
    }

    // ====================================
    // PLAYBACK CONTROL
    // ====================================

    async togglePlayback() {
        // COMPOSITION LENS (sprint 2): one transport. Under the Composition lens the canvas shows the composition,
        // so Play/Stop plays and stops it (Composer/page/lens.js); under the row lens nothing here changes.
        const transport = window.lrcComposer?.transport;
        if (transport && transport.owns()) {
            transport.toggle();
            this.updatePlayButton();
            return;
        }
        if (this.isPlaying) {
            this.stopPlayback();
        } else {
            await this.startPlayback();
        }
    }

    async startPlayback(startPhaseMs = 0) {
        try {
            await this.initAudioContext();

            if (this.spacesPlotByLayer.every(layer => layer.length === 0)) {
                alert('No rhythm data available. Please generate a rhythm first.');
                return;
            }

            // Prepare timing + events
            this.prepareLayerEvents();
            this.configureTiming(startPhaseMs);

            console.log('Starting playback (tick scheduler)...');

            this.isPlaying = true;
            this.updatePlayButton();

            // Kick off scheduler loop
            this.runScheduler();

            // Notify other modules
            const normalizedStartPhaseMs = Number.isFinite(startPhaseMs)
                ? Math.max(0, startPhaseMs)
                : 0;
            window.dispatchEvent(new CustomEvent('playbackStarted', {
                detail: {
                    cycleDuration: this.cycleDuration,
                    cycleDurationMs: this.cycleDuration * 1000,
                    tempo: this.tempo,
                    phaseMs: normalizedStartPhaseMs
                }
            }));

        } catch (error) {
            console.error('Failed to start playback:', error);
            this.isPlaying = false;
            this.updatePlayButton();
        }
    }

    stopPlayback() {
        console.log('Stopping playback...');

        this.isPlaying = false;
        this.updatePlayButton();

        // Stop scheduler
        if (this.schedulerTimer) {
            clearTimeout(this.schedulerTimer);
            this.schedulerTimer = null;
        }

        if (this.legatoEnabled) {
            this.releaseAllLayerVoices({ immediate: true });
        }
        this.activeLayerVoices = [null, null, null, null];

        // Stop all voices
        const stopAt = this.audioContext ? this.audioContext.currentTime : 0;
        this.activeVoices.forEach(voice => voice.stop(stopAt));
        this.activeVoices.clear();

        // Release bridge voices
        this.bridgeVoices.forEach((_, idx) => this.releaseBridgeVoice(idx));
        this.pendingBridgeHold = false;
        this.pendingBridgeReleaseTicks = [null, null, null, null];

        // Clear scheduled events (legacy compatibility)
        this.scheduledEvents.forEach(id => clearTimeout(id));
        this.scheduledEvents = [];

        // Notify other modules
        window.dispatchEvent(new CustomEvent('playbackStopped'));
    }

    /**
     * Build repeating event lists for each layer (tick-based).
     */
    prepareLayerEvents() {
        this.scheduler.prepareLayerEvents();
    }

    /**
     * Configure timing params for the scheduler.
     */
    configureTiming(startPhaseMs = 0) {
        this.scheduler.configureTiming(startPhaseMs);
    }

    /**
     * Scheduler loop: schedules events in the upcoming lookahead window.
     */
    runScheduler() {
        this.scheduler.runScheduler();
    }

    /**
     * Convert AudioContext time to absolute tick (monotonic from transport start).
     */
    timeToAbsTick(targetTime) {
        return this.scheduler.timeToAbsTick(targetTime);
    }

    /**
     * Convert absolute tick back to AudioContext time.
     */
    absTickToTime(absTick) {
        return this.scheduler.absTickToTime(absTick);
    }

    /**
     * Adjust cycle duration in real time while maintaining phase.
     */
    handleCycleDurationChange(newDuration) {
        this.scheduler.handleCycleDurationChange(newDuration);
    }

    /**
     * Adjust tempo multiplier in real time while maintaining phase (optional phase override).
     */
    setTempoMultiplier(newTempo, { phaseMs = null } = {}) {
        this.scheduler.setTempoMultiplier(newTempo, { phaseMs });
    }

    /**
     * Current phase within the cycle in milliseconds.
     */
    computeCurrentPhaseMs() {
        return this.scheduler.computeCurrentPhaseMs();
    }

    /**
     * Notify listeners (e.g., visuals) of tempo/cycle changes.
     */
    emitTempoChange({ phaseMs = 0 } = {}) {
        this.scheduler.emitTempoChange({ phaseMs });
    }

    /**
     * Push the current transport phase to visuals after UI/view transitions.
     */
    resyncVisuals() {
        if (!this.isPlaying) return;
        const phaseMs = this.computeCurrentPhaseMs();
        this.emitTempoChange({ phaseMs });
    }

    /**
     * Arm bridge/cleanup based on transport: choose the nearest upcoming event across all layers (legato off).
     */
    armTransportBridge() {
        this.scheduler.armTransportBridge();
    }

    /**
     * Schedule all layer events whose startTick falls within [startAbs, endAbs).
     */
    scheduleWindow(startAbs, endAbs) {
        this.scheduler.scheduleWindow(startAbs, endAbs);
    }

    playNoteAtTime(noteData, duration, layerIndex, layerState, startTime, absTick = null) {
        if (!this.audioContext || !this.layerNodes[layerIndex]) return;

        // If we're bridging a tempo change (legato off), release bridge voice just before the next note
        if (this.pendingBridgeHold || this.pendingBridgeReleaseTicks[layerIndex] != null) {
            const releaseTick = this.pendingBridgeReleaseTicks[layerIndex];
            if (releaseTick == null || (absTick != null && absTick >= releaseTick)) {
                this.pendingBridgeHold = false;
                this.pendingBridgeReleaseTicks[layerIndex] = null;
                console.log('[ToneRowPlayback] Tempo bridge: releasing held bridge voice before next note');
                this.releaseBridgeVoice(layerIndex);
                // Clear any legato-forced state for this layer after handoff
                // (only applies to the bridge layer; legato setting itself is untouched)
                this.lastNoteTickAbs[layerIndex] = absTick ?? this.lastNoteTickAbs[layerIndex];
            }
        }

        // After a tempo change, clear any hanging voices before the next note starts
        if (this.pendingTempoCleanup) {
            this.pendingTempoCleanup = false;
            console.log('[ToneRowPlayback] Tempo cleanup: releasing all voices before next note after tempo change');
            this.releaseAllLayerVoices({ immediate: true });
            this.stopAllVoices();
            // Also clear any bridge voices/flags
            this.pendingBridgeHold = false;
            this.pendingBridgeReleaseTicks = [null, null, null, null];
            this.bridgeVoices.forEach((_, idx) => this.releaseBridgeVoice(idx));
        }

        const frequency = noteData.frequency;

        // Frequency limit check
        const maxFrequency = this.maxFrequencyHz;
        if (frequency > maxFrequency) {
            console.warn(`🚫 Frequency ${frequency.toFixed(2)}Hz exceeds limit ${maxFrequency.toFixed(2)}Hz`);
            return;
        }

        // Dynamic muting checks at schedule time
        const currentlyMuted = noteData.isMutedByFrequency || this.isNoteMutedBySelection(noteData.globalSpacesIndex);
        if (currentlyMuted || this.isLayerMuted(layerIndex)) {
            return;
        }

        const noteEventDetail = this.createNoteEventDetail(noteData, duration, layerIndex);
        if (noteEventDetail) {
            window.dispatchEvent(new CustomEvent('layerNoteTriggered', {
                detail: noteEventDetail
            }));
        }

        window.lrcMidiOut?.scheduleNote(noteData, duration, layerIndex, startTime, this.legatoEnabled);

        const useLegato = this.legatoEnabled;

        if (useLegato) {
            this.startLegatoNote(noteData, layerIndex, layerState, startTime);
        } else {
            this.startStandardNote(noteData, duration, layerIndex, layerState, startTime);
        }

        // Track last note per layer for potential bridging
        this.lastNoteByLayer[layerIndex] = noteData;
        if (absTick != null) {
            this.lastNoteTickAbs[layerIndex] = absTick;
            // store pulse length (ticks) at play time for window checks
            const rhythmValue = this.currentRhythms[layerIndex];
            const pulseTicks = this.cycleTicks / Math.max(1, rhythmValue || 1);
            this.lastNotePulseTicks[layerIndex] = pulseTicks;
        }
    }

    /**
     * Check mute/solo for a layer.
     */
    isLayerMuted(layerIndex) {
        const layerKey = ['a', 'b', 'c', 'd'][layerIndex];
        if (!layerKey) return false;
        if (this.soloLayer && this.soloLayer !== layerKey) return true;
        return this.mutedLayers.has(layerKey);
    }

    // A layer's sound id. Layer states from before the shared voice library carry `waveform` instead of `sound`.
    getLayerSound(layerState) {
        return layerState?.sound || layerState?.waveform || 'sine';
    }

    // Build one note's voice through the shared voice library (window.lrcVoices, from Audio/lrc-voices-bridge.js), or
    // the bare oscillator if a note fires before that module has loaded. duration null holds until release (legato).
    // Returns a handle: release(at, seconds), fadeOut(at, seconds), stop(at), setFrequency(hz, at, glideSec), onComplete(cb).
    createLayerVoice(layerIndex, layerState, frequency, start, duration) {
        const options = {
            ctx: this.audioContext,
            destination: this.layerNodes[layerIndex].gain,
            sound: this.getLayerSound(layerState),
            frequency,
            when: start,
            adsr: layerState.adsr,
            peak: this.getHighFrequencyAttenuation(frequency),
            duration
        };
        if (window.lrcVoices) {
            try {
                return window.lrcVoices.createLayerVoice(options);
            } catch (err) {
                console.warn('⚠️ Voice library failed; playing a bare oscillator:', err);
            }
        }
        return this.createOscillatorVoice(options);
    }

    startStandardNote(noteData, duration, layerIndex, layerState, startTime = null) {
        const start = Math.max(
            startTime != null ? startTime : this.audioContext.currentTime,
            this.audioContext.currentTime
        );
        const handle = this.createLayerVoice(layerIndex, layerState, noteData.frequency, start, duration);

        const { sustain, release } = layerState.adsr;
        const endTime = start + Math.max(0.01, duration);
        this.activeLayerVoices[layerIndex] = {
            handle,
            release: Math.max(release, 0.01),
            sustain,
            endTime,
            noteData: {
                globalSpacesIndex: noteData.globalSpacesIndex,
                ratio: noteData.ratio,
                frequency: noteData.frequency,
                isMutedByFrequency: noteData.isMutedByFrequency
            }
        };
        this.trackVoiceLifecycle(handle, layerIndex);
    }

    // Legato: one held voice per layer, released when the next note starts. A struck sound can't hold, so it simply
    // strikes again on each note (its own envelope dies away; the release damps it if it is still sounding).
    startLegatoNote(noteData, layerIndex, layerState, startTime = null) {
        if (!this.audioContext) return;

        const now = this.audioContext.currentTime;
        const start = Math.max(startTime != null ? startTime : now, now);

        // The held voice lets go when the next note STARTS, not now: the scheduler books notes up to its lookahead
        // ahead, and a release at currentTime opened a gap of up to that long before every new note — and a fast
        // note, released before it had even begun, sounded only as a short fade (a click).
        this.releaseLayerVoice(layerIndex, { at: start });
        const handle = this.createLayerVoice(layerIndex, layerState, noteData.frequency, start, null);

        const { sustain, release } = layerState.adsr;
        const endTime = null; // legato holds until explicitly released
        this.activeLayerVoices[layerIndex] = {
            handle,
            release: Math.max(release, 0.01),
            sustain,
            endTime,
            noteData: {
                globalSpacesIndex: noteData.globalSpacesIndex,
                ratio: noteData.ratio,
                frequency: noteData.frequency,
                isMutedByFrequency: noteData.isMutedByFrequency
            }
        };

        this.trackVoiceLifecycle(handle, layerIndex);
    }

    trackVoiceLifecycle(handle, layerIndex = null) {
        this.activeVoices.add(handle);

        handle.onComplete(() => {
            this.activeVoices.delete(handle);

            if (layerIndex !== null) {
                const voice = this.activeLayerVoices[layerIndex];
                if (voice && voice.handle === handle) {
                    this.activeLayerVoices[layerIndex] = null;
                }
            }
        });
    }

    // `at`: when the release begins (default now; never earlier than now).
    releaseLayerVoice(layerIndex, { immediate = false, at = null } = {}) {
        const voice = this.activeLayerVoices[layerIndex];
        if (!voice || !this.audioContext) return;

        const now = this.audioContext.currentTime;
        const when = Number.isFinite(at) ? Math.max(at, now) : now;
        const releaseTime = immediate ? Math.min(voice.release, 0.05) : voice.release;
        voice.handle.release(when, Math.max(releaseTime, 0.01));

        this.activeLayerVoices[layerIndex] = null;
    }

    releaseAllLayerVoices(options = {}) {
        this.activeLayerVoices.forEach((voice, layerIndex) => {
            if (voice) {
                this.releaseLayerVoice(layerIndex, options);
            }
        });
    }

    /**
     * Fade out and stop every sounding voice right away (used for hard cleanup).
     */
    stopAllVoices() {
        this.audioEngine.stopAllVoices();
    }

    /**
     * Start a temporary bridge voice to sustain until next note (legato off).
     */
    startBridgeVoice(layerIndex, noteData, layerState) {
        if (!this.audioContext || !this.layerNodes[layerIndex]) return;
        const freq = Number(noteData?.frequency) || Number(noteData?.freq) || null;
        if (!Number.isFinite(freq)) return;

        const highFreqAtten = this.getHighFrequencyAttenuation(freq);
        const options = {
            ctx: this.audioContext,
            destination: this.layerNodes[layerIndex].gain,
            sound: this.getLayerSound(layerState),
            frequency: freq,
            when: this.audioContext.currentTime,
            level: (Number(layerState.adsr?.sustain) || 1) * highFreqAtten
        };
        let handle;
        if (window.lrcVoices) {
            try {
                handle = window.lrcVoices.createBridgeVoice(options);
            } catch (err) {
                console.warn('⚠️ Voice library failed; bridging with a bare oscillator:', err);
            }
        }
        if (handle === undefined) {
            handle = this.createOscillatorVoice({
                ...options,
                adsr: { attack: 0.01, decay: 0, sustain: 1, release: 0.02 },
                peak: options.level,
                duration: null
            });
        }
        if (!handle) return; // a struck sound: nothing to sustain

        this.bridgeVoices[layerIndex] = { handle, ratio: noteData.ratio };
    }

    /**
     * Release a bridge voice softly.
     */
    releaseBridgeVoice(layerIndex) {
        const bridge = this.bridgeVoices[layerIndex];
        if (!bridge || !this.audioContext) return;
        bridge.handle.release(this.audioContext.currentTime, 0.02);
        this.bridgeVoices[layerIndex] = null;
    }

    /**
     * The bare-oscillator voice every layer played before the shared voice library, kept for a note that fires
     * before Audio/lrc-voices-bridge.js has loaded: one oscillator (sine/triangle/sawtooth/square; anything else
     * plays a sine) into a linear ADSR gain. Same handle shape as the library's.
     */
    createOscillatorVoice({ ctx, destination, sound, frequency, when, adsr, peak, duration }) {
        const oscillator = ctx.createOscillator();
        oscillator.type = ['sine', 'triangle', 'sawtooth', 'square'].includes(sound) ? sound : 'sine';
        oscillator.frequency.setValueAtTime(frequency, when);

        const envelope = ctx.createGain();
        envelope.gain.setValueAtTime(0, when);

        oscillator.connect(envelope);
        envelope.connect(destination);

        const { attack, decay, sustain, release } = adsr;
        const sustainGain = sustain * peak;
        envelope.gain.linearRampToValueAtTime(peak, when + attack);
        envelope.gain.linearRampToValueAtTime(sustainGain, when + attack + decay);
        if (duration == null) {
            envelope.gain.setValueAtTime(sustainGain, when + attack + decay + 0.01);
        } else {
            const sustainTime = Math.max(0, duration - attack - decay - release);
            envelope.gain.setValueAtTime(sustainGain, when + attack + decay + sustainTime);
            envelope.gain.linearRampToValueAtTime(0, when + duration);
        }

        oscillator.start(when);
        if (duration != null) oscillator.stop(when + Math.max(0.01, duration));

        let released = false;
        let ended = false;
        let completeCb = null;
        oscillator.onended = () => {
            ended = true;
            if (completeCb) completeCb();
        };
        const fade = (at, seconds) => {
            try {
                envelope.gain.cancelScheduledValues(at);
                envelope.gain.setValueAtTime(envelope.gain.value, at);
                envelope.gain.linearRampToValueAtTime(0, at + seconds);
                oscillator.stop(at + seconds + 0.01);
            } catch (err) {
                try { oscillator.stop(); } catch (_) {}
            }
        };

        return {
            release(at, seconds = Math.max(release, 0.01)) {
                if (released || ended) return;
                released = true;
                fade(at, Math.max(seconds, 0.01));
            },
            fadeOut(at, seconds = 0.02) {
                if (ended) return;
                released = true;
                fade(at, seconds);
            },
            stop(at) {
                try { oscillator.stop(at); } catch (_) {}
            },
            setFrequency(hz, at, glideSec = 0) {
                const param = oscillator.frequency;
                const safeTarget = Math.max(0.0001, hz);
                if (typeof param.cancelAndHoldAtTime === 'function') param.cancelAndHoldAtTime(at);
                else {
                    param.cancelScheduledValues(at);
                    param.setValueAtTime(Math.max(0.0001, param.value), at);
                }
                if (glideSec > 0.001) param.exponentialRampToValueAtTime(safeTarget, at + glideSec);
                else param.setValueAtTime(safeTarget, at);
            },
            onComplete(cb) {
                completeCb = cb;
                if (ended) cb();
            }
        };
    }

    toggleLegatoMode() {
        this.legatoEnabled = !this.legatoEnabled;
        this.updateLegatoButton();

        if (!this.legatoEnabled) {
            // Ensure any sustained notes fade out when legato is disabled
            this.releaseAllLayerVoices();
        }

        console.log(`🎼 Legato mode ${this.legatoEnabled ? 'enabled' : 'disabled'}`);

        window.dispatchEvent(new CustomEvent('legatoModeChanged', {
            detail: { enabled: this.legatoEnabled }
        }));
    }

    updateLegatoButton() {
        const legatoBtn = document.getElementById('legato-toggle');
        if (!legatoBtn) return;

        legatoBtn.classList.toggle('active', this.legatoEnabled);
    }

    // COMPOSITION LENS (sprint 2): is whatever the canvas shows playing? (the row, or under the lens its composition)
    transportIsPlaying() {
        const transport = window.lrcComposer?.transport;
        return transport && transport.owns() ? transport.isPlaying() : this.isPlaying;
    }

    updatePlayButton() {
        const playBtn = document.getElementById('play-stop-btn');
        if (playBtn) {
            if (this.transportIsPlaying()) { // COMPOSITION LENS (sprint 2): was this.isPlaying
                playBtn.textContent = '⏹ Stop';
                playBtn.classList.add('playing');
            } else {
                playBtn.textContent = '▶ Play';
                playBtn.classList.remove('playing');
            }
        }

        if (window.partitionsGlobalControls) {
            window.partitionsGlobalControls.updatePlayButtonState();
        }
    }

    // ====================================
    // UTILITY FUNCTIONS
    // ====================================

    dbToLinear(db) {
        return this.audioEngine.dbToLinear(db);
    }

    normalizeRatioValue(ratioValue) {
        if (!Number.isFinite(ratioValue) || ratioValue <= 0) return null;
        let normalized = ratioValue;
        while (normalized >= 2) normalized /= 2;
        while (normalized < 1) normalized *= 2;
        return normalized;
    }

    findFractionForRatio(ratioValue) {
        if (!Number.isFinite(ratioValue)) return null;

        // Step 4: the same answer as the scan below, remembered per ratio value for this scale (it ran per note).
        if (this._fractionCacheFor !== this.availableRatios) {
            this._fractionCacheFor = this.availableRatios;
            this._fractionCache = new Map();
        }
        if (this._fractionCache.has(ratioValue)) return this._fractionCache.get(ratioValue);
        const found = this.findFractionForRatioUncached(ratioValue);
        if (this._fractionCache.size < 200000) this._fractionCache.set(ratioValue, found);
        return found;
    }

    findFractionForRatioUncached(ratioValue) {
        if (this.availableRatios && this.availableRatios.length > 0) {
            let bestMatch = null;
            let smallestDiff = Infinity;

            for (const ratioObj of this.availableRatios) {
                const diff = Math.abs(ratioObj.ratio - ratioValue);
                if (diff < smallestDiff) {
                    smallestDiff = diff;
                    bestMatch = ratioObj;
                }
            }

            if (bestMatch && smallestDiff < 1e-4) {
                return bestMatch.fraction;
            }
        }

        if (window.lrcModule && typeof window.lrcModule.decimalToFraction === 'function') {
            return window.lrcModule.decimalToFraction(ratioValue);
        }

        return null;
    }

    createNoteEventDetail(noteData, duration, layerIndex) {
        if (!noteData || typeof layerIndex !== 'number') return null;

        const layerNames = ['A', 'B', 'C', 'D'];
        const layerName = layerNames[layerIndex] || `Layer${layerIndex + 1}`;
        const normalizedRatio = this.normalizeRatioValue(noteData.ratio);
        const ratioFraction = normalizedRatio ? this.findFractionForRatio(normalizedRatio) : null;

        if (!ratioFraction) {
            return null;
        }

        return {
            layerIndex,
            layerName,
            ratioFraction,
            ratioNormalized: normalizedRatio,
            ratioRaw: noteData.ratio,
            frequency: noteData.frequency,
            globalSpacesIndex: typeof noteData.globalSpacesIndex === 'number' ? noteData.globalSpacesIndex : null,
            durationSeconds: Number.isFinite(duration) ? duration : null,
            legato: this.legatoEnabled,
            timestamp: performance.now()
        };
    }

    getSortedPlaybackFamilies(families) {
        return this.consonanceFamiliesUI.getSortedPlaybackFamilies(families);
    }

    generatePlaybackFamiliesPage(families, containerId = 'consonance-families-container') {
        return this.consonanceFamiliesUI.generatePlaybackFamiliesPage(families, containerId);
    }

    changeFamilySort() {
        this.consonanceFamiliesUI.changeFamilySort();
    }

    goToFamilyPage(pageNum) {
        this.consonanceFamiliesUI.goToFamilyPage(pageNum);
    }

    refreshPlaybackFamiliesDisplay() {
        this.consonanceFamiliesUI.refreshPlaybackFamiliesDisplay();
    }

    updateSortControls() {
        this.consonanceFamiliesUI.updateSortControls();
    }
}

// ====================================
// ADSR KNOBS
// ====================================

class ADSRKnob {
    constructor(container, param, initialValue, config) {
        this.container = container;
        this.param = param;
        this.value = initialValue;
        this.config = {
            min: config.min || 0,
            max: config.max || 1,
            step: config.step || 0.001,
            unit: config.unit || 's',
            precision: config.precision || 3,
            ...config
        };
        
        this.isDragging = false;
        this.disabled = false;
        this.startY = 0;
        this.startValue = 0;
        
        this.createElement();
        this.setupEventListeners();
        this.updateDisplay();
    }
    
    createElement() {
        this.element = document.createElement('div');
        this.element.className = 'knob-container';
        this.element.innerHTML = `
            <div class="knob-label">${this.param}</div>
            <div class="knob">
                <div class="knob-indicator"></div>
            </div>
            <div class="knob-value"></div>
        `;
        
        this.knob = this.element.querySelector('.knob');
        this.indicator = this.element.querySelector('.knob-indicator');
        this.valueDisplay = this.element.querySelector('.knob-value');
        
        this.container.appendChild(this.element);
    }
    
    setupEventListeners() {
        // Mouse drag
        this.knob.addEventListener('mousedown', (e) => {
            e.preventDefault();
            if (this.disabled) return;
            this.isDragging = true;
            this.startY = e.clientY;
            this.startValue = this.value;
            this.knob.classList.add('active');
            
            document.addEventListener('mousemove', this.handleMouseMove.bind(this));
            document.addEventListener('mouseup', this.handleMouseUp.bind(this));
        });
        
        // Double-click for direct input
        this.knob.addEventListener('dblclick', () => {
            if (this.disabled) return;
            this.showDirectInput();
        });
    }

    // Gray the knob out and ignore drags/typing (its value is kept); `title` says why.
    setDisabled(disabled, title = '') {
        this.disabled = !!disabled;
        this.element.style.opacity = this.disabled ? '0.35' : '';
        this.element.title = this.disabled ? title : '';
        this.element.setAttribute('aria-disabled', this.disabled ? 'true' : 'false');
        this.knob.style.cursor = this.disabled ? 'not-allowed' : '';
    }
    
    handleMouseMove(e) {
        if (!this.isDragging) return;
        
        const deltaY = this.startY - e.clientY; // Inverted: up = increase
        const sensitivity = 0.005;
        const change = deltaY * sensitivity * (this.config.max - this.config.min);
        
        this.setValue(this.startValue + change);
    }
    
    handleMouseUp() {
        this.isDragging = false;
        this.knob.classList.remove('active');
        document.removeEventListener('mousemove', this.handleMouseMove.bind(this));
        document.removeEventListener('mouseup', this.handleMouseUp.bind(this));
    }
    
    showDirectInput() {
        const input = document.createElement('input');
        input.className = 'knob-input';
        input.type = 'number';
        input.value = this.config.unit === 'ms' ? 
            (this.value * 1000).toFixed(0) : 
            this.value.toFixed(this.config.precision);
        input.step = this.config.step;
        
        this.element.appendChild(input);
        input.focus();
        input.select();
        
        const handleInput = () => {
            if (handleInput.handled) return;
            handleInput.handled = true;
            if (!input.isConnected) return;
            let newValue = parseFloat(input.value);
            if (this.config.unit === 'ms') {
                newValue = newValue / 1000; // Convert ms to seconds
            }
            this.setValue(newValue);
            if (input.parentElement) {
                input.remove();
            }
        };
        
        input.addEventListener('blur', handleInput, { once: true });
        input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                handleInput();
            } else if (e.key === 'Escape') {
                if (!handleInput.handled && input.parentElement) {
                    handleInput.handled = true;
                    input.remove();
                }
            }
        });
    }
    
    setValue(newValue) {
        this.value = Math.max(this.config.min, Math.min(this.config.max, newValue));
        this.updateDisplay();
        
        // Notify parent of change
        if (this.onChange) {
            this.onChange(this.value);
        }
    }
    
    updateDisplay() {
        // Update indicator rotation (270 degrees range)
        const normalizedValue = (this.value - this.config.min) / (this.config.max - this.config.min);
        const rotation = (normalizedValue * 270) - 135; // -135° to +135°
        this.indicator.style.transform = `translateX(-50%) rotate(${rotation}deg)`;
        
        // Update value display
        let displayValue;
        if (this.config.unit === 'ms') {
            displayValue = `${(this.value * 1000).toFixed(0)}ms`;
        } else if (this.config.unit === 'dB' && this.param === 'sustain') {
            displayValue = `${(20 * Math.log10(this.value)).toFixed(1)}dB`;
        } else {
            displayValue = `${this.value.toFixed(this.config.precision)}${this.config.unit}`;
        }
        this.valueDisplay.textContent = displayValue;
    }
}

// Initialize ToneRowPlayback when DOM is loaded
let toneRowPlayback;

document.addEventListener('DOMContentLoaded', () => {
    toneRowPlayback = new ToneRowPlayback();
    window.toneRowPlayback = toneRowPlayback; // Make globally accessible
});
