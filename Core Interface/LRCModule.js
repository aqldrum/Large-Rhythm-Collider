// LRCModule.js - Core Large Rhythm Collider Module
// Handles mathematical calculations, rhythm generation, and scale analysis

class LRCModule {
    constructor() {
        // Core state
        this.currentRhythms = [8, 7, 6, 5];
        this.currentGrid = 0;
        this.currentCompositeRhythm = [];
        this.currentSpacesPlot = [];
        this.currentSpacesPlotByLayer = [[], [], [], []];
        this.currentLayerMap = []; // Tracks which layers contribute to each position
        this.currentSpacesLayerMap = [];
        this.currentRatios = [];
        this.ratioFrequencies = new Map();
        this.currentSpacesMapping = new Map(); // Maps ratio fractions to spaces plot indices
        
        // Initialize
        this.setupEventListeners();
        console.log('LRC Module initialized');
    }

    // ====================================
    // CORE MATHEMATICAL FUNCTIONS
    // ====================================

    gcd(a, b) {
        a = Math.abs(a);
        b = Math.abs(b);
        while (b) {
            [a, b] = [b, a % b];
        }
        return a;
    }

    // SCALING ORDER step 1 (2026-11-27): divide before multiplying. (a*b)/gcd went inexact as soon as a*b passed
    // 2^53, even when the lcm itself fit; a/gcd*b is exact whenever the lcm fits, and the same value otherwise.
    lcm(a, b) {
        return (a / this.gcd(a, b)) * b;
    }

    static gcdBig(a, b) {
        while (b) { const t = a % b; a = b; b = t; }
        return a;
    }

    // The exact grid as a BigInt, for any size (calculateTotalLCM's Number is exact only up to 2^53).
    calculateTotalLCMExact(...layers) {
        const present = layers.filter(v => Number.isFinite(v) && v > 0);
        if (present.length === 0) return 0n;
        return present.reduce((grid, v) => {
            const b = BigInt(Math.round(v));
            return (grid / LRCModule.gcdBig(grid, b)) * b;
        }, 1n);
    }

    // SCALING ORDER step 5: the onset count without enumerating anything. Onsets of a layer of value v are the
    // multiples of grid/v, a subgroup of order v of the cyclic grid; two layers share gcd(v, w) of them. So the
    // union is inclusion–exclusion over gcds of the distinct layer values.
    static countOnsets(layers) {
        const vals = [...new Set(layers.filter(v => Number.isFinite(v) && v > 0).map(v => Math.round(v)))];
        const g = (a, b) => { while (b) { const t = a % b; a = b; b = t; } return a; };
        let total = 0;
        const n = vals.length;
        for (let mask = 1; mask < (1 << n); mask++) {
            let gg = 0, bits = 0;
            for (let i = 0; i < n; i++) if (mask & (1 << i)) { gg = g(gg, vals[i]); bits++; }
            total += (bits % 2 === 1 ? 1 : -1) * gg;
        }
        return total;
    }

    // The exact reduced fraction of fundamental/space folded into [1, 2), from integers (no search). Both must be
    // safe integers; the denominator divides space·2^k ≤ fundamental, so nothing here leaves 2^53.
    static exactFoldedFraction(fundamental, space) {
        let n = fundamental, d = space;
        let a = n, b = d;
        while (b) { const t = a % b; a = b; b = t; }
        n /= a; d /= a;
        while (n >= 2 * d) { if (n % 2 === 0) n /= 2; else d *= 2; }
        while (n < d) { if (d % 2 === 0) d /= 2; else n *= 2; }
        return `${n}/${d}`;
    }

    // COMPOSITION LENS (sprint 2): the grid of the layers given, ignoring missing ones. Callers pass only the active
    // layers (`...activeLayers`), so a rhythm with blank C and D used to compute lcm(x, undefined) = NaN. Missing,
    // zero or non-numeric layers are skipped now; four whole layers give exactly what they gave before (lcm(1, a)
    // is a, then the same chain). No layer at all: 0 (no grid).
    calculateTotalLCM(...layers) {
        const present = layers.filter(v => Number.isFinite(v) && v > 0);
        if (present.length === 0) return 0;
        const grid = present.reduce((grid, v) => this.lcm(grid, v), 1);
        // Past 2^53 the Number can't be exact: give the correctly rounded value of the exact grid, so every caller
        // that recomputes it gets the same Number (step 1).
        if (grid > Number.MAX_SAFE_INTEGER && present.every(Number.isSafeInteger)) {
            return Number(this.calculateTotalLCMExact(...present));
        }
        return grid;
    }

    // ====================================
    // ENHANCED RHYTHM GENERATION WITH LAYER TRACKING
    // ====================================

    // SCALING ORDER step 1: a k-way merge on the exact onset fractions i/v instead of a Map of float positions and a
    // sort. Comparing i/v with j/w is i·w vs j·v (both < v·w, exact while layers stay under ~9.4e7), so coincident
    // onsets are found exactly at any grid. Positions are exact whenever the grid is (≤ 2^53) — then rhythm and
    // layerMap are exactly what the Map version gave — and the correctly rounded BigInt value past it. The spaces
    // are computed alongside, exactly while the fundamental (= grid / fastest layer, the largest space) is under
    // 2^53, and kept for generateSpacesPlot.
    generateCompositeRhythm(layers) {
        const filteredLayers = layers.filter(layer => layer > 0);
        if (filteredLayers.length === 0) return { rhythm: [], layerMap: [] };
        if (!filteredLayers.every(v => Number.isSafeInteger(v) && v <= LRCModule.MERGE_LAYER_LIMIT)) {
            return this.generateCompositeRhythmLegacy(layers);
        }

        const layerNames = ['A', 'B', 'C', 'D'];
        const vals = [], letters = [];
        layers.forEach((layer, layerIndex) => {
            if (layer > 0) { vals.push(layer); letters.push(layerNames[layerIndex]); }
        });
        const m = vals.length;
        const gridBig = this.calculateTotalLCMExact(...vals);
        const gridSafe = gridBig <= BigInt(Number.MAX_SAFE_INTEGER);
        const gridN = Number(gridBig);
        const stepN = vals.map(v => gridN / v);                     // exact when the grid is
        const stepBig = gridSafe ? null : vals.map(v => gridBig / BigInt(v));
        // grid / lcm(v, w) for each pair, as Numbers: exact whenever the pair is ever adjacent (that space is
        // that factor times a positive integer, and no space exceeds the fundamental).
        const pairFactor = new Map();
        const factorFor = (v, w) => {
            const key = v < w ? v * 1e8 + w : w * 1e8 + v;
            let f = pairFactor.get(key);
            if (f === undefined) {
                const l = (v / this.gcd(v, w)) * w;
                f = { l, g: Number(gridBig / BigInt(l)) };
                pairFactor.set(key, f);
            }
            return f;
        };

        const rhythm = [], layerMap = [], spaces = [];
        const k = new Array(m).fill(0);
        const equal = new Array(m);
        let count = 0, prevB = -1, prevK = 0, prevPos = 0;

        for (;;) {
            let b = -1;
            for (let j = 0; j < m; j++) {
                if (k[j] >= vals[j]) continue;
                if (b < 0 || k[j] * vals[b] < k[b] * vals[j]) b = j;
            }
            if (b < 0) break;
            const kb = k[b], vb = vals[b];
            const here = [];
            let ne = 0;
            for (let j = 0; j < m; j++) {
                if (k[j] < vals[j] && k[j] * vb === kb * vals[j]) { here.push(letters[j]); equal[ne++] = j; }
            }
            for (let e = 0; e < ne; e++) k[equal[e]]++;

            const pos = gridSafe ? kb * stepN[b] : Number(BigInt(kb) * stepBig[b]);
            if (count > 0) {
                if (gridSafe) {
                    spaces.push(pos - prevPos);
                } else {
                    const vp = vals[prevB], f = factorFor(vp, vb);
                    spaces.push(f.g * (kb * (f.l / vb) - prevK * (f.l / vp)));
                }
            }
            rhythm.push(pos);
            layerMap.push(here);
            count++;
            prevB = b; prevK = kb; prevPos = pos;
        }
        // the wraparound space, last onset back to the grid (the first onset is always 0)
        spaces.push(gridSafe ? gridN - prevPos : Number(stepBig[prevB]) * (vals[prevB] - prevK));

        this._lastComposite = { rhythm, spaces, gridN, gridBig, gridSafe };
        return { rhythm, layerMap };
    }

    // The original Map-and-sort composite: still used for layers too large for the exact merge (> 9e7).
    generateCompositeRhythmLegacy(layers) {
        const filteredLayers = layers.filter(layer => layer > 0);
        if (filteredLayers.length === 0) return { rhythm: [], layerMap: [] };

        const totalLCM = this.calculateTotalLCM(...filteredLayers);
        const compositeMap = new Map(); // Track ALL layers for each position
        const layerNames = ['A', 'B', 'C', 'D'];
        
        // Add all multiples for each layer, accumulating layer IDs for each position
        layers.forEach((layer, layerIndex) => {
            if (layer > 0) {
                const groupingSize = totalLCM / layer;
                for (let i = 0; i < layer; i++) {
                    const position = i * groupingSize;
                    
                    if (compositeMap.has(position)) {
                        // Add this layer to existing position
                        compositeMap.get(position).layers.push(layerNames[layerIndex]);
                    } else {
                        // Create new position with this layer
                        compositeMap.set(position, {
                            position: position,
                            layers: [layerNames[layerIndex]]
                        });
                    }
                }
            }
        });
        
        // Sort by position and store complete layer tracking info
        const sortedEntries = Array.from(compositeMap.values()).sort((a, b) => a.position - b.position);
        const rhythm = sortedEntries.map(entry => entry.position);
        const layerMap = sortedEntries.map(entry => entry.layers);
        
        return { rhythm, layerMap };
    }

    generateSpacesPlot(compositeRhythm, totalLCM, layerMap) {
        if (compositeRhythm.length === 0) return { spacesPlot: [], spacesLayerMap: [] };

        // Step 1: the merge already computed these spaces exactly (identical to the differences below whenever the
        // grid is ≤ 2^53, and still exact past it while the fundamental fits).
        const cached = this._lastComposite;
        if (cached && cached.rhythm === compositeRhythm && cached.gridN === totalLCM) {
            const spacesLayerMap = new Array(compositeRhythm.length);
            for (let i = 0; i < compositeRhythm.length; i++) spacesLayerMap[i] = (layerMap && layerMap[i]) || ['Composite'];
            return { spacesPlot: cached.spaces.slice(), spacesLayerMap };
        }

        const spacesPlot = [];
        const spacesLayerMap = [];

        // Calculate spaces between consecutive values
        for (let i = 0; i < compositeRhythm.length - 1; i++) {
            const currentValue = compositeRhythm[i];
            const nextValue = compositeRhythm[i + 1];
            const spaceValue = nextValue - currentValue;
            
            spacesPlot.push(spaceValue);
            
            // The space/duration is owned by whichever layer(s) generate the CURRENT attack point
            const spaceLayers = layerMap[i] || ['Composite'];
            spacesLayerMap.push(spaceLayers);
        }

        // Add wraparound space
        const lastValue = compositeRhythm[compositeRhythm.length - 1];
        const firstValue = compositeRhythm[0];
        const wraparoundSpace = totalLCM - lastValue + firstValue;
        spacesPlot.push(wraparoundSpace);

        // Wraparound space is owned by the last attack
        const wraparoundLayers = layerMap[layerMap.length - 1] || ['Composite'];
        spacesLayerMap.push(wraparoundLayers);
        
        return { spacesPlot, spacesLayerMap };
    }

    // ====================================
    // SPACES PLOT BY LAYER CALCULATION
    // ====================================

    calculateSpacesPlotByLayer(spacesPlot, spacesLayerMap, layers = null) {
        const spacesPlotByLayer = [[], [], [], []]; // [A, B, C, D]

        // Use provided layers or fallback to current (for standalone calculations)
        const rhythmsToUse = layers || this.currentRhythms;

        // Step 2: one pass instead of an indexOf per layer pulse (O(N²)). A layer's pulses, in order, are exactly
        // the onsets whose layer list names it — when the layer map belongs to the current composite (always so
        // from generateRhythm). Past 2^53 the indexOf below also silently dropped pulses whose float position
        // didn't match; this keeps every one.
        if (spacesLayerMap && spacesLayerMap.length === spacesPlot.length
            && this._lastComposite && this._lastComposite.rhythm === this.currentCompositeRhythm
            && this.currentCompositeRhythm.length === spacesPlot.length) {
            const letterIndex = { A: 0, B: 1, C: 2, D: 3 };
            const active = [0, 1, 2, 3].map(i => rhythmsToUse[i] > 0);
            for (let i = 0; i < spacesPlot.length; i++) {
                const owners = spacesLayerMap[i];
                if (!owners) continue;
                for (let o = 0; o < owners.length; o++) {
                    const li = letterIndex[owners[o]];
                    if (li !== undefined && active[li]) spacesPlotByLayer[li].push(spacesPlot[i]);
                }
            }
            return spacesPlotByLayer;
        }

        // For each active layer, find the space values at positions where that layer has attacks
        rhythmsToUse.forEach((layerValue, layerIndex) => {
            if (layerValue > 0) {
                const layerLetter = ['A', 'B', 'C', 'D'][layerIndex];
                const groupingSize = this.currentGrid / layerValue;
                
                // Generate the positions where this layer has attacks
                const layerPositions = [];
                for (let i = 0; i < layerValue; i++) {
                    layerPositions.push(i * groupingSize);
                }
                
                // Find the corresponding space values from the full spaces plot
                // Each layer position corresponds to a space in the composite rhythm
                const layerSpaces = [];
                for (let pos of layerPositions) {
                    // Find this position in the composite rhythm and get its corresponding space
                    const compositeIndex = this.currentCompositeRhythm.indexOf(pos);
                    if (compositeIndex >= 0 && compositeIndex < spacesPlot.length) {
                        layerSpaces.push(spacesPlot[compositeIndex]);
                    }
                }
                
                spacesPlotByLayer[layerIndex] = layerSpaces;
            }
        });
        
        return spacesPlotByLayer;
    }

    // ====================================
    // FUNDAMENTAL AND RANGE CALCULATIONS
    // ====================================

    calculateFundamental() {
        // Fundamental = Grid / Layer A (fastest layer)
        const activeLayers = this.currentRhythms.filter(layer => layer > 0);
        if (activeLayers.length === 0) return 0;
        
        const layerA = Math.max(...activeLayers); // Fastest layer
        return this.currentGrid / layerA;
    }

    calculateRange() {
        // Range = quotient between fastest and slowest layer
        // Exclude layer values of 1 (inactive layers)
        const activeLayers = this.currentRhythms.filter(layer => layer > 1);
        if (activeLayers.length === 0) return 0;

        const fastest = Math.max(...activeLayers);
        const slowest = Math.min(...activeLayers);
        return fastest / slowest;
    }

    calculatePulseToGrouping() {
        // P/G = (sum of layer values) / (sum of groupings)
        // Exclude layers with value 1 from both calculations
        const activeLayers = this.currentRhythms.filter(layer => layer > 1);
        if (activeLayers.length === 0) return 0;

        const layerSum = activeLayers.reduce((sum, layer) => sum + layer, 0);
        const groupingSum = activeLayers.reduce((sum, layer) => sum + (this.currentGrid / layer), 0);

        return groupingSum > 0 ? layerSum / groupingSum : 0;
    }

    getRhythmInfoData() {
        const activeLayers = this.currentRhythms.filter(layer => layer > 0);
        const displayLayers = activeLayers.filter(layer => layer > 1);
        const layersForDisplay = displayLayers.length > 0 ? displayLayers : [...activeLayers];
        const displayGroupings = layersForDisplay.map(layer => Math.round(this.currentGrid / layer));

        const fundamental = this.calculateFundamental();
        const range = this.calculateRange();
        const pulseToGrouping = this.calculatePulseToGrouping();

        // Calculate average deviation only for 12-tone scales
        const uniqueTones = new Set(this.currentRatios.map(r => r.fraction));
        uniqueTones.delete("2/1"); // Exclude octave
        const avgDeviation = uniqueTones.size === 12 ? this.calculateAverageDeviation(this.currentSpacesPlot) : null;

        // Calculate additional metrics
        const contributingLayers = this.currentRhythms.filter(layer => layer > 1);
        const layerSum = contributingLayers.reduce((sum, layer) => sum + layer, 0);
        const density = this.currentGrid > 0 ? (layerSum / this.currentGrid) * 100 : 0;



        // Step 5: exact strings for the numbers that pass 2^53, and the onset count even when nothing was listed
        const exactGrid = typeof this.currentGridExact === 'bigint' ? this.currentGridExact : null;
        const fastest = activeLayers.length ? Math.max(...activeLayers) : 0;
        const gridExact = exactGrid !== null ? exactGrid.toString() : String(this.currentGrid);
        const fundamentalExact = (exactGrid !== null && fastest > 0) ? (exactGrid / BigInt(Math.round(fastest))).toString() : null;
        const displayGroupingsExact = exactGrid !== null
            ? layersForDisplay.map(layer => (exactGrid / BigInt(Math.round(layer))).toString())
            : displayGroupings.map(String);

        return {
            layers: activeLayers,
            displayLayers: layersForDisplay,
            displayGroupings: displayGroupings,
            displayGroupingsExact,
            grid: this.currentGrid,
            gridExact,
            fundamentalExact,
            calculatorOnly: this.calculatorOnly ? this.calculatorOnly.reason : null,
            onsetCount: this.calculatorOnly ? this.calculatorOnly.onsets : this.currentCompositeRhythm.length,
            fundamental: fundamental,
            range: range,
            pulseToGrouping: pulseToGrouping,
            avgDeviation: avgDeviation,
            density: density,
            compositeLength: this.calculatorOnly ? this.calculatorOnly.onsets : this.currentCompositeRhythm.length,
            layerSum: layerSum,
            pitchCount: uniqueTones.size,
            spacesPlotByLayer: this.currentSpacesPlotByLayer,
            compositeRhythm: this.currentCompositeRhythm
        };
    }

    // ====================================
    // ENHANCED RATIO ANALYSIS WITH FREQUENCY TRACKING
    // ====================================

    generateRatiosWithFrequency(spacesPlot) {
        if (spacesPlot.length === 0) return { ratios: [], frequencies: new Map(), spacesMapping: new Map() };
        
        // Reset frequency tracking
        this.ratioFrequencies.clear();
        
        // A loop, not Math.max(...spacesPlot): spreading a row-sized array overflows the stack past ~124k onsets
        // (Composer sprint fix, 2026-10-22).
        let fundamental = spacesPlot[0];
        for (let i = 1; i < spacesPlot.length; i++) if (spacesPlot[i] > fundamental) fundamental = spacesPlot[i];
        const ratioMap = new Map();
        const spacesMapping = new Map(); // Maps fraction -> array of spaces plot indices

        // Step 1: exact fractions from the integers when the spaces are integers (always, from the merge), cached
        // per distinct space. The old decimalToFraction searched denominators ≤ 1000 — exact whenever the
        // fundamental is ≤ 1000 (the denominator divides space·2^k ≤ fundamental), approximate past it, and
        // ~1000 steps per space (5.8 s at 48k onsets). Same strings wherever it was exact.
        const exact = Number.isSafeInteger(fundamental);
        const fractionBySpace = new Map();

        // Single pass through spaces plot - count frequency, sum grid occupation, AND track indices
        spacesPlot.forEach((space, index) => {
            if (space > 0) {
                // Convert space to ratio and compress to single octave
                let ratio = fundamental / space;
                while (ratio >= 2) ratio /= 2;
                while (ratio < 1) ratio *= 2;

                let fraction = fractionBySpace.get(space);
                if (fraction === undefined) {
                    fraction = (exact && Number.isSafeInteger(space))
                        ? LRCModule.exactFoldedFraction(fundamental, space)
                        : this.decimalToFraction(ratio);
                    fractionBySpace.set(space, fraction);
                }
                
                // Track frequency count and grid occupation sum
                if (ratioMap.has(fraction)) {
                    const existing = ratioMap.get(fraction);
                    existing.frequency++;
                    existing.gridOccupation += space;
                } else {
                    ratioMap.set(fraction, {
                        ratio: ratio,
                        fraction: fraction,
                        cents: this.ratioToCents(ratio),
                        frequency: 1,
                        gridOccupation: space
                    });
                }
                
                // Track spaces plot indices for this fraction
                if (!spacesMapping.has(fraction)) {
                    spacesMapping.set(fraction, []);
                }
                spacesMapping.get(fraction).push(index);
            }
        });
        
        // Store final frequencies
        ratioMap.forEach((ratioData, fraction) => {
            this.ratioFrequencies.set(fraction, ratioData.frequency);
        });
        
        return {
            ratios: Array.from(ratioMap.values()).sort((a, b) => a.ratio - b.ratio),
            frequencies: this.ratioFrequencies,
            spacesMapping: spacesMapping
        };
    }

    calculateAverageDeviation(spacesPlot) {
        if (!spacesPlot || spacesPlot.length === 0) {
            return null;
        }
        
        const fundamental = spacesPlot[0];
        const ratios = new Set(["1/1"]); // Always include 1/1
        let centsValues = [0]; // Array to store all cents values
        
        spacesPlot.forEach(space => {
            if (space === fundamental) return;
            let denominator = space;
            while (denominator <= fundamental) {
                const ratio = fundamental / denominator;
                if (ratio > 1 && ratio <= 2) {
                    const gcd = this.gcd(fundamental, denominator);
                    const simplifiedNumerator = fundamental / gcd;
                    const simplifiedDenominator = denominator / gcd;
                    const ratioStr = `${simplifiedNumerator}/${simplifiedDenominator}`;
                    ratios.add(ratioStr);
                    const centsValue = this.ratioToCents(simplifiedNumerator / simplifiedDenominator);
                    centsValues.push(centsValue);
                }
                denominator *= 2;
            }
        });
        
        // Sort and normalize the cents values to the same octave
        centsValues = centsValues.map(c => Number((c % 1200).toFixed(20))).sort((a, b) => a - b);
        
        // For deviation calculation, ensure we have exactly 13 values including the octave
        const deviationCentsValues = [...new Set(centsValues)];
        deviationCentsValues.push(1200);
        
        // Only calculate for 12-tone scales (13 values including octave)
        if (deviationCentsValues.length !== 13) {
            return null;
        }
        
        const deviations = [];
        for (let i = 1; i < deviationCentsValues.length; i++) {
            const intervalDistance = deviationCentsValues[i] - deviationCentsValues[i - 1];
            const deviation = Math.abs(100 - intervalDistance);
            deviations.push(deviation);
        }
        
        // Calculate average deviation
        const totalDeviation = deviations.reduce((sum, deviation) => sum + deviation, 0);
        return deviations.length > 0 ? totalDeviation / deviations.length : null;
    }

    // ====================================
    // TONE ROW GENERATION FUNCTIONS
    // ====================================

    generateToneRowData(spacesPlot, fundamentalFreq = 110) {
        if (!spacesPlot || spacesPlot.length === 0) return [];
        
        // Largest space as fundamental; a loop, not a spread (stack overflow past ~124k onsets; 2026-10-22)
        let fundamental = spacesPlot[0];
        for (let i = 1; i < spacesPlot.length; i++) if (spacesPlot[i] > fundamental) fundamental = spacesPlot[i];
        const toneRowData = [];
        
        spacesPlot.forEach((space, index) => {
            const ratio = fundamental / space;
            const frequency = fundamentalFreq * ratio;
            
            // Calculate octave for MIDI export
            let octave = 1;
            let tempRatio = ratio;
            while (tempRatio >= 2) {
                tempRatio /= 2;
                octave++;
            }
            
            toneRowData.push({
                index: index,
                spaceValue: space,
                ratio: ratio,
                frequency: frequency,
                octave: octave,
                cents: this.ratioToCents(ratio)
            });
        });
        
        return toneRowData;
    }

    generateToneRowDataByLayer(spacesPlotByLayer, fundamentalFreq = 110) {
        return spacesPlotByLayer.map(layerSpaces => {
            return this.generateToneRowData(layerSpaces, fundamentalFreq);
        });
    }

    // ====================================
    // UTILITY FUNCTIONS
    // ====================================

    decimalToFraction(decimal) {
        const tolerance = 1e-6;
        let numerator = 1;
        let denominator = 1;
        let minError = Math.abs(decimal - 1);
        
        for (let d = 1; d <= 1000; d++) {
            const n = Math.round(decimal * d);
            const error = Math.abs(decimal - n/d);
            
            if (error < minError) {
                minError = error;
                numerator = n;
                denominator = d;
                
                if (error < tolerance) break;
            }
        }
        
        // Simplify fraction
        const gcd = this.gcd(numerator, denominator);
        return `${numerator / gcd}/${denominator / gcd}`;
    }

    ratioToCents(ratio) {
        return Math.log2(ratio) * 1200;
    }

    checkSpecialScale(ratios, targetPitches = 12) {
        const uniqueTones = new Set(ratios.map(r => r.fraction));
        uniqueTones.delete("2/1"); // Exclude the octave
        return uniqueTones.size === targetPitches;
    }

    // ====================================
    // EVENT LISTENERS AND UI INTERACTION
    // ====================================

    setupEventListeners() {
        // Form submission is now handled by LRCHudController to prevent duplicate listeners
        // LRCHudController calls setRhythms() which calls generateRhythm()

        // Individual input change handlers for real-time updates
        ['layer-a', 'layer-b', 'layer-c', 'layer-d'].forEach(id => {
            const input = document.getElementById(id);
            if (input) {
                input.addEventListener('input', () => {
                    // Could add real-time preview here
                });
            }
        });

        // Toggle buttons for collapsible sections
        this.setupToggleButtons();
    }

    setupToggleButtons() {
        const toggleButtons = [
            { btn: 'toggle-scale', content: 'scale-content' },
            { btn: 'toggle-visualization', content: 'visualization-content' },
            { btn: 'toggle-playback', content: 'playback-content' },
            { btn: 'toggle-export', content: 'export-content' },
            { btn: 'toggle-search', content: 'search-content' }
        ];

        toggleButtons.forEach(({ btn, content }) => {
            const button = document.getElementById(btn);
            const contentEl = document.getElementById(content);
            
            if (button && contentEl) {
                button.addEventListener('click', () => {
                    const isVisible = contentEl.style.display !== 'none';
                    contentEl.style.display = isVisible ? 'none' : 'block';
                    
                    // Update button text to show +/− symbols
                    const baseText = button.textContent.replace(/[+−]/g, '').trim();
                    button.textContent = baseText + (isVisible ? ' +' : ' −');
                });
            }
        });
    }

    getLaunchRhythmsFromUrl() {
        const params = new URLSearchParams(window.location.search);
        const compactRhythm = params.get('layers') || params.get('rhythm');

        let launchLayers = [];

        if (compactRhythm) {
            launchLayers = compactRhythm
                .split(/[\s,:;]+/)
                .map(value => parseInt(value, 10))
                .filter(value => Number.isInteger(value) && value > 0)
                .slice(0, 4);
        } else {
            const parameterAliases = [
                ['a', 'layerA', 'layer-a'],
                ['b', 'layerB', 'layer-b'],
                ['c', 'layerC', 'layer-c'],
                ['d', 'layerD', 'layer-d']
            ];

            launchLayers = parameterAliases.map(keys => {
                for (const key of keys) {
                    const rawValue = params.get(key);
                    if (rawValue === null) continue;

                    const parsedValue = parseInt(rawValue, 10);
                    return Number.isInteger(parsedValue) && parsedValue > 0 ? parsedValue : 0;
                }

                return 0;
            });
        }

        if (!launchLayers.length || launchLayers.every(value => value <= 0)) {
            return null;
        }

        while (launchLayers.length < 4) {
            launchLayers.push(0);
        }

        return launchLayers.slice(0, 4);
    }

    // ====================================
    // MAIN GENERATION FUNCTION
    // ====================================

    generateRhythm() {
        console.log('Generating rhythm...');
        
        // CRITICAL: Stop all systems before generating new rhythm
        this.stopAllSystems();
        
        // Get input values
        const layerA = parseInt(document.getElementById('layer-a').value) || 0;
        const layerB = parseInt(document.getElementById('layer-b').value) || 0;
        const layerC = parseInt(document.getElementById('layer-c').value) || 0;
        const layerD = parseInt(document.getElementById('layer-d').value) || 0;
        
        const layers = [layerA, layerB, layerC, layerD];
        const activeLayers = layers.filter(l => l > 0);
        
        if (activeLayers.length === 0) {
            alert('Please enter at least one valid layer value');
            return;
        }
        
        console.log('Input layers:', layers);
        
        // Calculate grid (LCM)
        this.currentGrid = this.calculateTotalLCM(...activeLayers);
        this.currentGridExact = this.calculateTotalLCMExact(...activeLayers);

        // SCALING ORDER step 5: the calculator numbers come from the layers alone (no enumeration), so a rhythm too
        // large to list costs nothing to refuse. Past the limits nothing is enumerated and every module gets an
        // empty row; the HUD still shows the exact grid, fundamental, onset count and the rest.
        const tier = this.calculatorTier(activeLayers);
        this.calculatorOnly = tier.calculatorOnly ? tier : null;
        if (this.calculatorOnly) {
            console.warn('Calculator only (not enumerated):', tier.reason);
            this.currentCompositeRhythm = [];
            this.currentLayerMap = [];
            this.currentSpacesPlot = [];
            this.currentSpacesLayerMap = [];
            this.currentSpacesPlotByLayer = [[], [], [], []];
            this.currentRatios = [];
            this.currentSpacesMapping = new Map();
            this.ratioFrequencies = new Map();
            this.currentRhythms = layers;
            setTimeout(() => {
                this.updateUI();
                this.notifyModules();
            }, 0);
            return;
        }

        // Generate composite rhythm with layer tracking
        const { rhythm, layerMap } = this.generateCompositeRhythm(layers);
        this.currentCompositeRhythm = rhythm;
        this.currentLayerMap = layerMap;
        
        // Generate spaces plot with layer tracking
        const { spacesPlot, spacesLayerMap } = this.generateSpacesPlot(rhythm, this.currentGrid, layerMap);
        this.currentSpacesPlot = spacesPlot;
        this.currentSpacesLayerMap = spacesLayerMap;
        
        // Calculate spaces plot by layer (pass layers explicitly to avoid race condition)
        this.currentSpacesPlotByLayer = this.calculateSpacesPlotByLayer(spacesPlot, spacesLayerMap, layers);
        
        // Generate ratios with frequency analysis
        const ratioAnalysis = this.generateRatiosWithFrequency(spacesPlot);
        this.currentRatios = ratioAnalysis.ratios;
        this.currentSpacesMapping = ratioAnalysis.spacesMapping;
        
        // Store current rhythms
        this.currentRhythms = layers;
        
        console.log('Generation complete:', {
            grid: this.currentGrid,
            compositeLength: rhythm.length,
            spacesLength: spacesPlot.length,
            ratiosCount: this.currentRatios.length
        });
        
        // Ensure all data is ready before UI updates and event dispatch
        // Use setTimeout to ensure synchronous calculations complete
        setTimeout(() => {
            // Update UI
            this.updateUI();
            
            // Notify other modules (with complete data)
            this.notifyModules();
        }, 0);
    }

    // Step 5: the closed-form numbers for these layers, and whether the row may be enumerated. Enumeration needs
    //   onsets ≤ ENUMERATION_ONSET_LIMIT (from inclusion–exclusion: N = Σa − Σgcd(a,b) + Σgcd(a,b,c) − …),
    //   a fundamental (grid / fastest layer, the largest space) under 2^53, so every space is exact, and
    //   layers under MERGE_LAYER_LIMIT, where the exact merge's cross-products stay exact.
    calculatorTier(activeLayers) {
        const layers = activeLayers.filter(v => Number.isFinite(v) && v > 0);
        const onsets = LRCModule.countOnsets(layers);
        const gridExact = this.calculateTotalLCMExact(...layers);
        const fastest = layers.length ? Math.max(...layers) : 1;
        const fundamentalExact = layers.length ? gridExact / BigInt(Math.round(fastest)) : 0n;
        let reason = null;
        if (onsets > LRCModule.ENUMERATION_ONSET_LIMIT) {
            reason = `${onsets.toLocaleString('en-US')} onsets is past the ${LRCModule.ENUMERATION_ONSET_LIMIT.toLocaleString('en-US')}-onset limit`;
        } else if (fundamentalExact > BigInt(Number.MAX_SAFE_INTEGER)) {
            reason = `the fundamental (${fundamentalExact}) is past 2^53, where spaces stop being exact`;
        } else if (layers.some(v => v > LRCModule.MERGE_LAYER_LIMIT)) {
            reason = `a layer is past ${LRCModule.MERGE_LAYER_LIMIT.toLocaleString('en-US')}`;
        }
        return { calculatorOnly: reason !== null, reason, onsets, gridExact, fundamentalExact };
    }

    // ====================================
    // SYSTEM CONTROL METHODS
    // ====================================

    stopAllSystems() {
        console.log('🛑 Stopping all systems before rhythm generation...');
        
        // Stop playback system
        if (window.toneRowPlayback && window.toneRowPlayback.stopPlayback) {
            window.toneRowPlayback.stopPlayback();
        }
        
        // Stop any visualization animation (e.g., Hinges) before clearing
        if (window.lrcVisuals && typeof window.lrcVisuals.stopAnimation === 'function') {
            try { window.lrcVisuals.stopAnimation(); } catch(e) { console.warn('stopAnimation failed:', e); }
        }
        // Clear visualization canvas but preserve viz type selection
        if (window.lrcVisuals && window.lrcVisuals.clearVisualization) {
            window.lrcVisuals.clearVisualization();
        }
        
        // Reset interconsonance
        if (window.lrcInterconsonance && window.lrcInterconsonance.resetSection) {
            window.lrcInterconsonance.resetSection();
        }
        
        console.log('🛑 All systems stopped, ready for new generation');
    }

    // ====================================
    // STANDALONE CALCULATION METHOD FOR EXTERNAL USE
    // ====================================

    calculateRhythmDataStandalone(layerA, layerB, layerC, layerD) {
        const layers = [layerA, layerB, layerC, layerD];
        const activeLayers = layers.filter(l => l > 0);
        
        console.log('🔍 LRCModule standalone calculation for layers:', layers);
        
        if (activeLayers.length === 0) {
            console.warn('No active layers provided to standalone calculation');
            return null;
        }
        
        try {
            // Calculate grid (LCM) - this method should be pure
            const grid = this.calculateTotalLCM(...activeLayers);
            console.log('🔍 Calculated grid:', grid);
            
            // Generate composite rhythm - this should be pure
            const { rhythm, layerMap } = this.generateCompositeRhythm(layers);
            console.log('🔍 Generated rhythm length:', rhythm.length);
            console.log('🔍 First few rhythm values:', rhythm.slice(0, 10));
            
            // Generate spaces plot - this should be pure
            const { spacesPlot, spacesLayerMap } = this.generateSpacesPlot(rhythm, grid, layerMap);
            console.log('🔍 Generated spaces plot length:', spacesPlot.length);
            console.log('🔍 First few spaces values:', spacesPlot.slice(0, 10));
            
            // Calculate unique nodes
            const uniqueValues = new Set(rhythm);
            const nodeCount = uniqueValues.size;
            console.log('🔍 Calculated node count:', nodeCount);
            
            const result = {
                layers,
                grid,
                rhythm,
                layerMap,
                spacesPlot,
                spacesLayerMap,
                nodeCount,
                hp: grid // HP = Grid value
            };
            
            console.log('✅ Standalone calculation completed successfully');
            return result;
            
        } catch (error) {
            console.error('❌ Error in standalone calculation:', error);
            return null;
        }
    }
    
    // ====================================
    // UI UPDATE FUNCTIONS
    // ====================================

    updateUI() {
        this.updateGridDisplay();
        this.updateScaleTable();
        this.updateCompositeDisplay();
        this.updateSpacesDisplay();
        
        // Notify HUD controller to update rhythm info
        if (window.lrcHUD) {
            window.lrcHUD.updateRhythmInfoFromModule();
        }
    }

    updateGridDisplay() {
        const gridValueEl = document.getElementById('grid-value');
        const compositeLengthEl = document.getElementById('composite-length');
        
        const exactGrid = typeof this.currentGridExact === 'bigint' ? this.currentGridExact.toString() : this.currentGrid;
        if (gridValueEl) gridValueEl.textContent = exactGrid;
        if (compositeLengthEl) compositeLengthEl.textContent = this.calculatorOnly ? this.calculatorOnly.onsets : this.currentCompositeRhythm.length;
    }

    updateScaleTable() {
        const tableBody = document.getElementById('scale-table-body');
        const scaleStats = document.getElementById('scale-stats');
        
        if (!tableBody || !scaleStats) return;
        
        if (this.currentRatios.length === 0) {
            tableBody.innerHTML = '<tr><td colspan="4">No ratios to display</td></tr>';
            scaleStats.textContent = 'Pitches: 0';
            return;
        }
        
        const uniqueTones = new Set(this.currentRatios.map(r => r.fraction));
        uniqueTones.delete("2/1"); // Exclude octave
        scaleStats.textContent = `Pitches: ${uniqueTones.size}`;
        
        const totalGrid = this.currentSpacesPlot.reduce((sum, space) => sum + space, 0);
        
        // Sort by cents (ascending) - default view
        const sortedRatios = [...this.currentRatios].sort((a, b) => a.cents - b.cents);
        
        tableBody.innerHTML = sortedRatios.map(ratio => {
            const percentage = ((ratio.gridOccupation / totalGrid) * 100).toFixed(1);
            
            return `
                <tr>
                    <td>${ratio.fraction}</td>
                    <td>${ratio.cents.toFixed(1)}</td>
                    <td>${ratio.frequency}</td>
                    <td>${percentage}%</td>
                </tr>
            `;
        }).join('');
    }

    sortScaleTable(column) {
        const tableBody = document.getElementById('scale-table-body');
        if (!this.currentRatios.length) return;
        
        // Toggle sort direction or default to ascending for ratio/cents
        const isAscending = this.scaleSortState?.[column] !== 'asc';
        this.scaleSortState = { [column]: isAscending ? 'asc' : 'desc' };
        
        let sortedRatios;
        switch(column) {
            case 'ratio':
            case 'cents':
                sortedRatios = [...this.currentRatios].sort((a, b) => 
                    isAscending ? a.cents - b.cents : b.cents - a.cents
                );
                break;
            case 'count':
                sortedRatios = [...this.currentRatios].sort((a, b) => 
                    isAscending ? a.frequency - b.frequency : b.frequency - a.frequency
                );
                break;
            case 'percent':
                sortedRatios = [...this.currentRatios].sort((a, b) => 
                    isAscending ? a.gridOccupation - b.gridOccupation : b.gridOccupation - a.gridOccupation
                );
                break;
        }
        
        this.renderScaleTableRows(sortedRatios);
    }

    // The composite as text: the positions themselves while the grid is exact, else each onset's exact position
    // rebuilt from its exact spaces in BigInt (past 2^53 the Number positions are only the nearest doubles).
    compositeRhythmText() {
        const rhythm = this.currentCompositeRhythm;
        const cached = this._lastComposite;
        if (!cached || cached.rhythm !== rhythm || cached.gridSafe) return rhythm.join(', ');
        const out = new Array(rhythm.length);
        let pos = 0n;
        for (let i = 0; i < rhythm.length; i++) { out[i] = pos.toString(); pos += BigInt(cached.spaces[i]); }
        return out.join(', ');
    }

    updateCompositeDisplay() {
        const display = document.getElementById('composite-rhythm-display');
        if (display) {
            if (this.calculatorOnly) {
                display.textContent = `Not listed: ${this.calculatorOnly.reason}. Grid ${this.calculatorOnly.gridExact}, ${this.calculatorOnly.onsets.toLocaleString('en-US')} onsets.`;
            } else if (this.currentCompositeRhythm && this.currentCompositeRhythm.length > 0) {
                display.textContent = this.compositeRhythmText();
            } else {
                display.textContent = 'Generate a rhythm to view composite rhythm data';
            }
        }
    }

    updateSpacesDisplay() {
        const display = document.getElementById('spaces-plot-display');
        if (display) {
            if (this.calculatorOnly) {
                display.textContent = `Not listed: ${this.calculatorOnly.reason}.`;
            } else if (this.currentSpacesPlot && this.currentSpacesPlot.length > 0) {
                display.textContent = this.currentSpacesPlot.join(', ');
            } else {
                display.textContent = 'Generate a rhythm to view spaces plot data';
            }
        }
    }

    // ====================================
    // MODULE COMMUNICATION
    // ====================================

    notifyModules() {
        // Use ONLY event-based notification to prevent double calls
        // All modules should listen to 'rhythmGenerated' event instead of direct calls
        
        window.dispatchEvent(new CustomEvent('rhythmGenerated', {
            detail: {
                spacesPlot: this.currentSpacesPlot,
                spacesPlotByLayer: this.currentSpacesPlotByLayer,
                compositeRhythm: this.currentCompositeRhythm,
                layerMap: this.currentLayerMap,
                spacesLayerMap: this.currentSpacesLayerMap, // Add this line
                ratios: this.currentRatios,
                grid: this.currentGrid,
                rhythms: this.currentRhythms
            }
        }));
    }

    // ====================================
    // PUBLIC API FOR OTHER MODULES
    // ====================================

    getCurrentData() {
        return {
            spacesPlot: this.currentSpacesPlot,
            spacesPlotByLayer: this.currentSpacesPlotByLayer,
            compositeRhythm: this.currentCompositeRhythm,
            layerMap: this.currentLayerMap,
            spacesLayerMap: this.currentSpacesLayerMap, // Add this line
            ratios: this.currentRatios,
            grid: this.currentGrid,
            rhythms: this.currentRhythms
        };
    }

    setRhythms(layerA, layerB, layerC, layerD) {
        const values = [layerA, layerB, layerC, layerD];
        const inputIds = ['layer-a', 'layer-b', 'layer-c', 'layer-d'];

        inputIds.forEach((id, index) => {
            const input = document.getElementById(id);
            if (!input) return;

            const value = parseInt(values[index], 10);
            input.value = Number.isInteger(value) && value > 0 ? value : '';
        });

        this.generateRhythm();
    }
}

// SCALING ORDER constants. The exact merge compares i·w with j·v (both < v·w), exact while layers stay under
// √2^53 ≈ 9.49e7. Past ENUMERATION_ONSET_LIMIT onsets, or once the fundamental itself passes 2^53 (no exact
// spaces), Generate gives the calculator numbers only (step 5; the limit is a default awaiting Avery's ruling).
LRCModule.MERGE_LAYER_LIMIT = 9e7;
LRCModule.ENUMERATION_ONSET_LIMIT = 1000000;

// Initialize LRC Module when DOM is loaded
let lrcModule;

document.addEventListener('DOMContentLoaded', () => {
    lrcModule = new LRCModule();
    window.lrcModule = lrcModule; // Make globally accessible

    const launchRhythms = lrcModule.getLaunchRhythmsFromUrl();
    if (launchRhythms) {
        console.log('Loaded launch rhythm from URL:', launchRhythms.filter(value => value > 0).join(':'));
        lrcModule.setRhythms(...launchRhythms);
        return;
    }
    
    // Initialize display sections with placeholder content
    lrcModule.updateCompositeDisplay();
    lrcModule.updateSpacesDisplay();
    
    console.log('LRCModule ready - awaiting user input');
});


// Global wrapper functions for HTML onclick handlers
function sortScaleTable(column) {
    if (window.lrcModule) {
        window.lrcModule.sortScaleTable(column);
    }
}
