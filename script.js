class DraftingAssistant {
    constructor() {
        console.log('DraftingAssistant constructor called');
        this.cardData = [];
        this.collection = {};
        this.compareCollection = {};
        this.currentSet = null;
        this.onnxModel = null;
        this.selectedSearchIndex = -1; // Track selected search result
        this.currentSearchResults = []; // Store current search results for keyboard navigation
        
        // Initialize filters with responsive default
        this.filters = {
            rarities: [],
            colors: [],
            maxCards: this.getInitialDefaultMaxCards()
        };
        
        // Sorting state
        this.currentSort = {
            column: 'rating',
            direction: 'desc'
        };
        
        // Column visibility state
        this.visibleColumns = {
            color: true,
            rarity: true,
            rating: true,
            synergy: true,
            p1p1: true,
            compare: true
        };
        
        // Available sets in chronological order (newest to oldest) that have Premier Draft models
        this.availableSets = ['TRK', 'FRA', 'HOB', 'MSH', 'SOS', 'TMT', 'ECL', 'TLA', 'CUBE', 'OM1', 'EOE', 'FIN', 'TDM', 'DFT', 'PIO', 'FDN', 'DSK', 'BLB', 'MH3', 'OTJ', 'MKM', 'KTK', 'LCI', 'WOE', 'LTR', 'MOM', 'SIR', 'SNC', 'NEO', 'ONE', 'BRO', 'DMU'];
        console.log('Constructor complete, availableSets:', this.availableSets);

        // Keep deep model diagnostics local-only unless explicitly enabled.
        const hostname = window.location.hostname;
        const localHostnames = ['localhost', '127.0.0.1'];
        const urlParams = new URLSearchParams(window.location.search);
        this.modelDebugEnabled = localHostnames.includes(hostname) || urlParams.get('debugModel') === '1';

        // ORT Web WASM often throws opaque numeric Error messages (e.g. "10121728") in release builds.
        // Verbose logging can print the real failure (unsupported op, etc.) before that happens.
        if (this.modelDebugEnabled && typeof ort !== 'undefined' && ort.env) {
            ort.env.logLevel = 'verbose';
        }
        
        // Don't initialize here - wait for DOM ready
    }

    debugModelLog(...args) {
        if (this.modelDebugEnabled) {
            console.log('[ModelDebug]', ...args);
        }
    }

    summarizeNumericArray(values, label) {
        if (!values || values.length === 0) {
            return { label, count: 0 };
        }

        let min = Infinity;
        let max = -Infinity;
        let finiteCount = 0;
        let nanCount = 0;
        let sum = 0;

        values.forEach((v) => {
            if (!Number.isFinite(v)) {
                if (Number.isNaN(v)) nanCount++;
                return;
            }
            finiteCount++;
            sum += v;
            if (v < min) min = v;
            if (v > max) max = v;
        });

        const mean = finiteCount > 0 ? sum / finiteCount : null;
        return {
            label,
            count: values.length,
            finiteCount,
            nanCount,
            min: finiteCount > 0 ? min : null,
            max: finiteCount > 0 ? max : null,
            mean
        };
    }

    // Method to get initial default max cards (only used once during initialization)
    getInitialDefaultMaxCards() {
        if (window.innerWidth <= 768) {
            return '10'; // Mobile and small screens
        } else {
            return 'all'; // Desktop and larger screens
        }
    }

    async initializeEventListeners() {
        // Set selection
        document.getElementById('setSelect').addEventListener('change', (e) => {
            this.onSetChange(e.target.value);
        });

        // Collection controls
        document.getElementById('findCardBtn').addEventListener('click', async () => {
            await this.showAddCardModal();
        });

        document.getElementById('newDraftBtn').addEventListener('click', () => {
            this.clearDeck();
        });

        document.getElementById('importClipboardBtn').addEventListener('click', () => {
            this.importFromClipboard();
        });

        // Modal controls
        const modal = document.getElementById('addCardModal');
        const closeBtn = document.querySelector('.close');
        const cardSearch = document.getElementById('cardSearch');

        closeBtn.addEventListener('click', () => {
            modal.style.display = 'none';
        });

        window.addEventListener('click', (e) => {
            if (e.target === modal) {
                modal.style.display = 'none';
            }
        });

        cardSearch.addEventListener('input', (e) => {
            this.searchCards(e.target.value);
        });

        // Add keyboard navigation for search results
        cardSearch.addEventListener('keydown', (e) => {
            this.handleSearchKeyboard(e);
        });

        // Note: No window resize listener needed - user controls their own "Cards to Show" preference

        // Initialize filter listeners first
        this.initializeFilterListeners();
        
        // Initialize column visibility listeners
        this.initializeColumnVisibilityListeners();
        
        // Initialize sorting listeners
        this.initializeSortingListeners();
        
        // Initialize card image hover functionality
        this.initializeCardImageHover();

        // Load available sets
        await this.loadAvailableSets();
    }

    initializeFilterListeners() {
        // Add event listeners to all filter checkboxes
        document.querySelectorAll('input[name="rarity"], input[name="color"]').forEach(checkbox => {
            checkbox.addEventListener('change', () => {
                this.applyFilters();
            });
        });

        // Add event listener to max cards select
        const maxCardsSelect = document.getElementById('maxCardsSelect');
        if (maxCardsSelect) {
            // Set initial value based on screen size (only once during initialization)
            maxCardsSelect.value = this.getInitialDefaultMaxCards();
            this.filters.maxCards = maxCardsSelect.value;
            
            maxCardsSelect.addEventListener('change', () => {
                const maxCards = maxCardsSelect.value;
                this.filters.maxCards = maxCards;
                this.applyFilters();
            });
        }
    }

    initializeColumnVisibilityListeners() {
        // Add event listeners to column visibility checkboxes
        document.querySelectorAll('input[name="column"]').forEach(checkbox => {
            checkbox.addEventListener('change', () => {
                this.updateColumnVisibility();
            });
        });
    }

    initializeSortingListeners() {
        // Add event listeners to sortable column headers
        document.querySelectorAll('.sortable').forEach(header => {
            header.addEventListener('click', () => {
                const column = header.getAttribute('data-column');
                this.sortByColumn(column);
            });
        });
    }

    updateColumnVisibility() {
        // Get selected columns
        const selectedColumns = Array.from(document.querySelectorAll('input[name="column"]:checked'))
            .map(checkbox => checkbox.value);
        
        // Update visibility state
        this.visibleColumns = {
            color: selectedColumns.includes('color'),
            rarity: selectedColumns.includes('rarity'),
            rating: selectedColumns.includes('rating'),
            synergy: selectedColumns.includes('synergy'),
            p1p1: selectedColumns.includes('p1p1'),
            compare: selectedColumns.includes('compare')
        };
        
        // Update table headers
        document.querySelectorAll('.column-color').forEach(el => {
            el.classList.toggle('hidden', !this.visibleColumns.color);
        });
        document.querySelectorAll('.column-rarity').forEach(el => {
            el.classList.toggle('hidden', !this.visibleColumns.rarity);
        });
        document.querySelectorAll('.column-rating').forEach(el => {
            el.classList.toggle('hidden', !this.visibleColumns.rating);
        });
        document.querySelectorAll('.column-synergy').forEach(el => {
            el.classList.toggle('hidden', !this.visibleColumns.synergy);
        });
        document.querySelectorAll('.column-p1p1').forEach(el => {
            el.classList.toggle('hidden', !this.visibleColumns.p1p1);
        });
        document.querySelectorAll('.column-compare').forEach(el => {
            el.classList.toggle('hidden', !this.visibleColumns.compare);
        });
    }

    sortByColumn(column) {
        // Toggle sort direction if clicking the same column
        if (this.currentSort.column === column) {
            this.currentSort.direction = this.currentSort.direction === 'desc' ? 'asc' : 'desc';
        } else {
            this.currentSort.column = column;
            this.currentSort.direction = 'desc'; // Default to descending for new column
        }
        
        // Update sort indicators
        this.updateSortIndicators();
        
        // Re-apply filters which will trigger a sort
        this.applyFilters();
    }

    updateSortIndicators() {
        // Clear all sort indicators
        document.querySelectorAll('.sort-indicator').forEach(indicator => {
            indicator.textContent = '';
        });
        
        // Set indicator for current sort column
        const currentHeader = document.querySelector(`[data-column="${this.currentSort.column}"] .sort-indicator`);
        if (currentHeader) {
            currentHeader.textContent = this.currentSort.direction === 'desc' ? '▼' : '▲';
        }
    }

    initializeCardImageHover() {
        // Cache for card images to avoid repeated API calls
        this.cardImageCache = new Map();
        this.tooltipElement = document.getElementById('cardImageTooltip');
        this.currentHoverTimeout = null;
        this.currentCardName = null;
    }

    async showCardImage(cardName, x, y) {
        if (!this.tooltipElement || !cardName) return;
        
        // Clear any existing timeout
        if (this.currentHoverTimeout) {
            clearTimeout(this.currentHoverTimeout);
        }
        
        this.currentCardName = cardName;
        
        // Smart positioning to keep tooltip on screen
        const tooltipWidth = 300; // Max width from CSS
        const tooltipHeight = 420; // Max height from CSS
        const viewportWidth = window.innerWidth;
        const viewportHeight = window.innerHeight;
        const scrollX = window.scrollX;
        const scrollY = window.scrollY;
        
        // Calculate optimal position
        let finalX = x;
        let finalY = y;
        
        // Adjust horizontal position if tooltip would go off screen
        if (x + tooltipWidth > viewportWidth + scrollX) {
            finalX = x - tooltipWidth - 20; // Position to the left instead
        }
        
        // Adjust vertical position if tooltip would go off screen
        if (y + tooltipHeight > viewportHeight + scrollY) {
            finalY = Math.max(scrollY + 10, y - tooltipHeight + 50); // Position above
        }
        
        // Ensure tooltip doesn't go off the left edge
        finalX = Math.max(scrollX + 10, finalX);
        
        // Position tooltip
        this.tooltipElement.style.left = finalX + 'px';
        this.tooltipElement.style.top = finalY + 'px';
        this.tooltipElement.style.display = 'block';
        
        // Check cache first
        if (this.cardImageCache.has(cardName)) {
            const cachedImageUrl = this.cardImageCache.get(cardName);
            if (cachedImageUrl) {
                this.tooltipElement.innerHTML = `<img src="${cachedImageUrl}" alt="${cardName}" loading="lazy">`;
            } else {
                this.tooltipElement.innerHTML = `<div class="card-image-loading">Image not available</div>`;
            }
            return;
        }
        
        // Show loading state
        this.tooltipElement.innerHTML = `<div class="card-image-loading">Loading...</div>`;
        
        try {
            // Query Scryfall API
            const response = await fetch(`https://api.scryfall.com/cards/named?exact=${encodeURIComponent(cardName)}`);
            
            if (response.ok) {
                const cardData = await response.json();
                let imageUrl = null;
                
                // Try to get the best available image
                if (cardData.image_uris) {
                    imageUrl = cardData.image_uris.normal || cardData.image_uris.large || cardData.image_uris.small;
                } else if (cardData.card_faces && cardData.card_faces[0].image_uris) {
                    // Handle double-faced cards
                    imageUrl = cardData.card_faces[0].image_uris.normal || cardData.card_faces[0].image_uris.large || cardData.card_faces[0].image_uris.small;
                }
                
                // Cache the result
                this.cardImageCache.set(cardName, imageUrl);
                
                // Only update if we're still hovering the same card
                if (this.currentCardName === cardName && this.tooltipElement.style.display === 'block') {
                    if (imageUrl) {
                        this.tooltipElement.innerHTML = `<img src="${imageUrl}" alt="${cardName}" loading="lazy">`;
                    } else {
                        this.tooltipElement.innerHTML = `<div class="card-image-loading">Image not available</div>`;
                    }
                }
            } else {
                // Cache the failed result to avoid repeated API calls
                this.cardImageCache.set(cardName, null);
                if (this.currentCardName === cardName && this.tooltipElement.style.display === 'block') {
                    this.tooltipElement.innerHTML = `<div class="card-image-loading">Image not found</div>`;
                }
            }
        } catch (error) {
            console.warn('Error fetching card image:', error);
            this.cardImageCache.set(cardName, null);
            if (this.currentCardName === cardName && this.tooltipElement.style.display === 'block') {
                this.tooltipElement.innerHTML = `<div class="card-image-loading">Error loading image</div>`;
            }
        }
    }

    hideCardImage() {
        if (this.currentHoverTimeout) {
            clearTimeout(this.currentHoverTimeout);
        }
        
        this.currentHoverTimeout = setTimeout(() => {
            if (this.tooltipElement) {
                this.tooltipElement.style.display = 'none';
                this.currentCardName = null;
            }
        }, 150); // Small delay to prevent flickering
    }

    getFilterValues() {
        // Get selected rarities
        const selectedRarities = Array.from(document.querySelectorAll('input[name="rarity"]:checked'))
            .map(checkbox => checkbox.value);

        // Get selected colors
        const selectedColors = Array.from(document.querySelectorAll('input[name="color"]:checked'))
            .map(checkbox => checkbox.value);

        // Get max cards selection
        const maxCardsSelect = document.getElementById('maxCardsSelect');
        const maxCards = maxCardsSelect ? maxCardsSelect.value : '10';

        const filters = {
            rarities: selectedRarities,
            colors: selectedColors,
            maxCards: maxCards
        };

        console.log('Filter values read from UI:', filters);
        return filters;
    }

    applyFilters() {
        try {
            const filters = this.getFilterValues();
            console.log('Applying filters:', filters);

            let filteredData;
            
            // If "Deck" is selected, show all cards in collection regardless of rarity/color filters
            if (filters.maxCards === 'deck') {
                filteredData = this.cardData.filter(card => (this.collection[card.name] || 0) > 0);
                console.log('Deck filter selected - showing all cards in collection:', filteredData.length);
            } else {
                // Apply normal rarity and color filtering
                filteredData = this.cardData.filter(card => {
                    // Handle special rarity cards - treat them as mythic for filtering
                    let cardRarity = card.rarity.toLowerCase();
                    if (cardRarity === 'special') {
                        cardRarity = 'mythic';
                    }
                    
                    // If no rarities selected, show all rarities
                    const rarityMatch = filters.rarities.length === 0 || filters.rarities.includes(cardRarity);
                    // If no colors selected, show all colors  
                    const colorMatch = filters.colors.length === 0 || filters.colors.includes(card.color_identity);
                    return rarityMatch && colorMatch;
                });
                console.log('After rarity/color filtering:', filteredData.length);
                console.log('Selected rarities:', filters.rarities);
                console.log('Selected colors:', filters.colors);
            }

            // Update the filters object with current checkbox states
            this.filters = filters;

            // Update the pick order with filtered data
            this.updatePickOrderWithData(filteredData, filters.maxCards);
        } catch (error) {
            console.error('Error applying filters:', error);
            const tbody = document.querySelector('#pickOrderTable tbody');
            tbody.innerHTML = '<tr><td colspan="8">Error applying filters: ' + error.message + '</td></tr>';
        }
    }

    updateFilterStatus(filteredCount, totalCount) {
        // Filter status message removed as requested
    }

    async updatePickOrderWithData(filteredData, maxCards) {
        const tbody = document.querySelector('#pickOrderTable tbody');
        
        try {
            // Show loading message
            tbody.innerHTML = '<tr><td colspan="8">Calculating ratings...</td></tr>';
            
            // Get P1P1 ratings (empty collection)
            const p1p1Ratings = await this.getCardRatings({});
            
            // Get current ratings (with current collection)
            const currentRatings = await this.getCardRatings(this.collection);
            
            console.log(`P1P1 ratings (empty collection): ${p1p1Ratings.slice(0, 5).join(', ')}...`);
            console.log(`Current ratings (collection: ${Object.keys(this.collection).join(', ')}): ${currentRatings.slice(0, 5).join(', ')}...`);
            
            const pickOrderData = filteredData.map((card, index) => {
                const originalIndex = this.cardData.findIndex(c => c.name === card.name);
                return {
                    ...card,
                    rating: currentRatings[originalIndex] || 50,
                    p1p1_rating: p1p1Ratings[originalIndex] || 50,
                    synergy: (currentRatings[originalIndex] || 50) - (p1p1Ratings[originalIndex] || 50)
                };
            });

            // Update the main cardData array with ratings so they're available for search
            this.cardData.forEach((card, index) => {
                card.rating = currentRatings[index] || 50;
                card.p1p1_rating = p1p1Ratings[index] || 50;
                card.synergy = (currentRatings[index] || 50) - (p1p1Ratings[index] || 50);
            });

            console.log('Created pick order data, sorting by', this.currentSort.column, this.currentSort.direction);
            // Sort by current sort column and direction
            this.sortPickOrderData(pickOrderData);

            // Apply max cards filter after sorting
            let finalPickOrderData = pickOrderData;
            if (maxCards !== 'all' && maxCards !== 'deck') {
                const maxCardsNum = parseInt(maxCards);
                finalPickOrderData = pickOrderData.slice(0, maxCardsNum);
                console.log('After max cards filter:', finalPickOrderData.length);
            }

            // Filter status update removed as requested

            console.log('Displaying pick order with', finalPickOrderData.length, 'cards');
            this.displayPickOrder(finalPickOrderData);
        } catch (error) {
            console.error('Error in updatePickOrderWithData:', error);
            // Show error in table
            tbody.innerHTML = '<tr><td colspan="8">Error updating pick order: ' + error.message + '</td></tr>';
        }
    }

    sortPickOrderData(data) {
        data.sort((a, b) => {
            let aValue, bValue;
            
            switch (this.currentSort.column) {
                case 'name':
                    aValue = a.name.toLowerCase();
                    bValue = b.name.toLowerCase();
                    break;
                case 'color':
                    aValue = a.color_identity;
                    bValue = b.color_identity;
                    break;
                case 'rarity':
                    // Sort rarity by priority: mythic > rare > uncommon > common
                    const rarityOrder = { 'mythic': 4, 'rare': 3, 'uncommon': 2, 'common': 1, 'special': 4 };
                    aValue = rarityOrder[a.rarity.toLowerCase()] || 0;
                    bValue = rarityOrder[b.rarity.toLowerCase()] || 0;
                    break;
                case 'rating':
                    aValue = a.rating || 0;
                    bValue = b.rating || 0;
                    break;
                case 'synergy':
                    aValue = a.synergy || 0;
                    bValue = b.synergy || 0;
                    break;
                case 'p1p1':
                    aValue = a.p1p1_rating || 0;
                    bValue = b.p1p1_rating || 0;
                    break;
                default:
                    aValue = a.rating || 0;
                    bValue = b.rating || 0;
            }
            
            if (this.currentSort.direction === 'desc') {
                if (typeof aValue === 'string') {
                    return bValue.localeCompare(aValue);
                }
                return bValue - aValue;
            } else {
                if (typeof aValue === 'string') {
                    return aValue.localeCompare(bValue);
                }
                return aValue - bValue;
            }
        });
    }

    loadAvailableSets() {
        console.log('loadAvailableSets called');
        console.log('Available sets in chronological order:', this.availableSets);
        this.populateSetDropdown(this.availableSets);
    }

    populateSetDropdown(sets) {
        console.log('populateSetDropdown called with sets:', sets);
        const setSelect = document.getElementById('setSelect');
        console.log('setSelect element found:', setSelect);
        
        if (!setSelect) {
            console.error('setSelect element not found!');
            return;
        }
        
        setSelect.innerHTML = '';
        
        sets.forEach(set => {
            const option = document.createElement('option');
            option.value = set;
            option.textContent = set;
            setSelect.appendChild(option);
        });
        
        console.log('Dropdown populated with options:', setSelect.options.length);
        
        // Auto-select the first (most recent) set
        if (sets.length > 0) {
            setSelect.value = sets[0];
            console.log('Auto-selected set:', sets[0]);
            // Trigger the set change to load data
            this.onSetChange(sets[0]);
        }
    }

    async onSetChange(setName) {
        if (!setName) {
            this.currentSet = null;
            this.clearTable();
            return;
        }

        // Track set selection
        gtag('event', 'set_selected', {
            'event_category': 'Draft Assistant',
            'event_label': setName,
            'value': 1
        });

        console.log('Loading set:', setName);
        this.currentSet = setName;

        // Start new draft when changing sets
        this.collection = {};
        this.compareCollection = {};
        
        // Reset sort to rating descending
        this.currentSort = {
            column: 'rating',
            direction: 'desc'
        };
        this.updateSortIndicators();

        // Clear compare section when changing sets
        this.updateCompareTable();
        this.hideCompareSectionIfEmpty();

        // Show loading message
        const tbody = document.querySelector('#pickOrderTable tbody');
        tbody.innerHTML = '<tr><td colspan="7">Loading...</td></tr>';

        try {
            await this.loadCardData(setName);
            await this.loadModel(setName);
            this.applyFilters(); // Use filters instead of updatePickOrder
            
            // Update deck table
            this.updateDeckTable();
        } catch (error) {
            console.error('Error loading set:', error);
            tbody.innerHTML = '<tr><td colspan="7">Error loading set</td></tr>';
        }
    }

    async loadCardData(setName) {
        try {
            const response = await fetch(`data/cards/${setName}.csv`);
            const csvText = await response.text();
            this.cardData = this.parseCSV(csvText);
            this.cardnames = this.cardData.map(card => card.name);
        } catch (error) {
            console.error('Error loading card data:', error);
            alert('Failed to load card data for this set.');
        }
    }

    async loadModel(setName) {
        try {
            // Try to load the model, checking for both Premier and PickTwo formats
            const possiblePaths = [
                `data/onnx/${setName}_PickTwo.onnx`,
                `data/onnx/${setName}_Premier.onnx`
            ];
            
            let modelPath = null;
            let modelLoaded = false;
            /** @type {Error|null} Last failure from ort.InferenceSession.create (PickTwo or Premier). */
            let lastOnnxError = null;
            
            for (const path of possiblePaths) {
                try {
                    // Fetch bytes first, then create session from Uint8Array. Passing a URL string
                    // (especially with ?cachebust= query) to InferenceSession.create can confuse the
                    // WASM loader in some ORT Web builds; other sets may still work by luck.
                    const fetchUrl = `${path}?cb=${Date.now()}`;
                    console.log(`Fetching ONNX: ${fetchUrl}`);
                    const response = await fetch(fetchUrl, { cache: 'no-store' });
                    if (!response.ok) {
                        console.log(`No file at ${path} (${response.status})`);
                        continue;
                    }
                    const arrayBuffer = await response.arrayBuffer();
                    const modelBytes = new Uint8Array(arrayBuffer);

                    // Add timeout to prevent hanging
                    const timeoutPromise = new Promise((_, reject) => {
                        setTimeout(() => reject(new Error('Model loading timeout')), 30000); // 30 second timeout
                    });

                    const modelPromise = ort.InferenceSession.create(modelBytes, {
                        executionProviders: ['wasm']
                    });

                    this.model = await Promise.race([modelPromise, timeoutPromise]);
                    modelPath = path;
                    modelLoaded = true;
                    console.log(`Model loaded successfully for ${setName} from ${path} (${modelBytes.byteLength} bytes)`);
                    console.log('Model input names:', this.model.inputNames);
                    console.log('Model output names:', this.model.outputNames);
                    this.debugModelLog('Loaded model details', {
                        setName,
                        modelPath,
                        inputNames: this.model.inputNames,
                        outputNames: this.model.outputNames,
                        byteLength: modelBytes.byteLength
                    });
                    break;
                } catch (error) {
                    lastOnnxError = error instanceof Error ? error : new Error(String(error));
                    const errText = lastOnnxError.message || String(error);
                    console.log(`Failed to load model from ${path}:`, errText);
                    this.debugModelLog('Model load attempt failed', {
                        setName,
                        path,
                        error: errText,
                        stack: lastOnnxError.stack
                    });
                    continue;
                }
            }
            
            if (!modelLoaded) {
                const detail = lastOnnxError
                    ? lastOnnxError.message
                    : 'No ONNX Runtime error captured (e.g. fetch failed before ORT).';
                // Local / ?debugModel=1: full error is critical for diagnosing TMT vs other sets.
                if (this.modelDebugEnabled) {
                    console.error(`[ONNX] ${setName}: all load attempts failed. Last ORT error:`, lastOnnxError || detail);
                }
                throw new Error(
                    `No model loaded for ${setName} (tried PickTwo and Premier). Last error: ${detail}`
                );
            }
            
        } catch (error) {
            console.error('Error loading model:', error);
            this.model = null;
            // Don't alert here - we'll handle it gracefully in getCardRatings
        }
    }

    parseCSV(csvText) {
        const lines = csvText.split('\n');
        const headers = lines[0].split(',').map(h => h.trim().replace(/"/g, ''));
        const cards = [];

        for (let i = 1; i < lines.length; i++) {
            if (lines[i].trim()) {
                const values = this.parseCSVLine(lines[i]);
                const card = {};
                headers.forEach((header, index) => {
                    card[header] = values[index] || '';
                });
                cards.push(card);
            }
        }

        return cards;
    }

    parseCSVLine(line) {
        const values = [];
        let current = '';
        let inQuotes = false;
        
        for (let i = 0; i < line.length; i++) {
            const char = line[i];
            
            if (char === '"') {
                inQuotes = !inQuotes;
            } else if (char === ',' && !inQuotes) {
                values.push(current.trim());
                current = '';
            } else {
                current += char;
            }
        }
        
        values.push(current.trim());
        return values.map(v => v.replace(/"/g, ''));
    }

    async getCardRatings(collection = {}) {
        if (!this.model) {
            console.log('No model loaded, returning default ratings');
            this.debugModelLog('Fallback to default ratings: model is null', { set: this.currentSet });
            return new Array(this.cardData.length).fill(50);
        }

        try {
            // Convert collection object to vector format
            const collectionVector = new Array(this.cardData.length).fill(0);
            Object.entries(collection).forEach(([cardName, count]) => {
                const index = this.cardnames.indexOf(cardName);
                if (index !== -1) {
                    collectionVector[index] = count;
                }
            });

            // Create pack vector (all 1s as requested)
            const packVector = new Array(this.cardData.length).fill(1);

            console.log(`Collection vector: ${collectionVector.filter(c => c > 0).length} cards with count > 0`);
            console.log(`Pack vector: ${packVector.filter(p => p === 1).length} cards in pack`);

            const feeds = {
                collection: new ort.Tensor('float32', collectionVector, [1, this.cardData.length]),
                pack: new ort.Tensor('float32', packVector, [1, this.cardData.length])
            };
            this.debugModelLog('Inference feed shapes', {
                set: this.currentSet,
                collectionShape: feeds.collection.dims,
                packShape: feeds.pack.dims,
                cardCount: this.cardData.length
            });

            // Add timeout to prevent hanging
            const timeoutPromise = new Promise((_, reject) => {
                setTimeout(() => reject(new Error('Model inference timeout')), 15000); // 15 second timeout
            });
            
            const inferencePromise = this.model.run(feeds);
            const results = await Promise.race([inferencePromise, timeoutPromise]);

            console.log('Model output keys:', Object.keys(results));
            console.log('Model output structure:', results);

            // Try to find the scores in the output
            let scores;
            if (results.scores && results.scores.data) {
                scores = results.scores.data;
            } else if (results.output && results.output.data) {
                scores = results.output.data;
            } else if (results[Object.keys(results)[0]] && results[Object.keys(results)[0]].data) {
                // Use the first available output
                scores = results[Object.keys(results)[0]].data;
            } else {
                console.error('Could not find scores in model output:', results);
                this.debugModelLog('Fallback to default ratings: output tensor missing', {
                    set: this.currentSet,
                    outputKeys: Object.keys(results)
                });
                return new Array(this.cardData.length).fill(50);
            }

            console.log(`Raw scores: ${scores.slice(0, 5).join(', ')}...`);
            this.debugModelLog('Raw score stats', this.summarizeNumericArray(scores, 'rawScores'));

            // Normalize scores to 0-100 range using sigmoid
            const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
            const variance = scores.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / scores.length;
            const std = Math.sqrt(variance);
            if (!Number.isFinite(std) || std === 0) {
                this.debugModelLog('Potential degenerate score distribution', {
                    set: this.currentSet,
                    mean,
                    variance,
                    std
                });
            }

            const normalizedScores = scores.map(score => {
                const normalized = 1 / (1 + Math.exp(-(score - mean) / std));
                return normalized * 100;
            });

            console.log(`Normalized scores: ${normalizedScores.slice(0, 5).join(', ')}...`);
            this.debugModelLog('Normalized score stats', this.summarizeNumericArray(normalizedScores, 'normalizedScores'));

            return normalizedScores;
        } catch (error) {
            console.error('Error getting card ratings:', error);
            this.debugModelLog('Fallback to default ratings: inference exception', {
                set: this.currentSet,
                message: error.message
            });
            return new Array(this.cardData.length).fill(50);
        }
    }

    async updatePickOrder() {
        if (!this.cardData || !this.cardnames.length) return;

        // Use the filtering system to update the pick order
        this.applyFilters();
    }

    displayPickOrder(pickOrderData) {
        const tbody = document.querySelector('#pickOrderTable tbody');
        tbody.innerHTML = '';

        if (pickOrderData.length === 0) {
            tbody.innerHTML = '<tr><td colspan="8">No cards found</td></tr>';
            return;
        }

        pickOrderData.forEach(card => {
            const row = document.createElement('tr');
            row.setAttribute('data-color', card.color_identity);
            
            row.innerHTML = `
                <td><span class="card-name-hoverable" data-card-name="${this.escapeHtmlAttribute(card.name)}">${card.name}</span></td>
                <td class="column-color ${this.visibleColumns.color ? '' : 'hidden'}"><span class="color-${card.color_identity}">${card.color_identity}</span></td>
                <td class="column-rarity ${this.visibleColumns.rarity ? '' : 'hidden'} rarity-${this.getRarityClass(card.rarity)}">${this.getRarityAbbreviation(card.rarity)}</td>
                <td class="column-rating ${this.visibleColumns.rating ? '' : 'hidden'} rating ${this.getRatingClass(card.rating)}">${card.rating.toFixed(1)}</td>
                <td class="column-synergy ${this.visibleColumns.synergy ? '' : 'hidden'} synergy ${card.synergy >= 0 ? 'synergy-positive' : 'synergy-negative'}">${card.synergy >= 0 ? '+' : ''}${card.synergy.toFixed(1)}</td>
                <td class="column-p1p1 ${this.visibleColumns.p1p1 ? '' : 'hidden'} rating ${this.getRatingClass(card.p1p1_rating)}">${card.p1p1_rating.toFixed(1)}</td>
                <td class="column-compare ${this.visibleColumns.compare ? '' : 'hidden'}">
                    <button class="btn btn-compare" data-card-name="${this.escapeHtmlAttribute(card.name)}">Compare</button>
                </td>
                <td>
                    <button class="btn btn-pick" data-card-name="${this.escapeHtmlAttribute(card.name)}">Pick</button>
                </td>
            `;
            tbody.appendChild(row);
        });

        // Add event listeners for pick buttons
        this.addTableButtonListeners();
        
        // Add event listeners for card name hover
        this.addCardNameHoverListeners();
        
        // Update deck table
        this.updateDeckTable();
    }

    escapeHtmlAttribute(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }

    addTableButtonListeners() {
        // Add event listeners for pick buttons
        const pickButtons = document.querySelectorAll('#pickOrderTable .btn-pick');
        pickButtons.forEach(button => {
            button.addEventListener('click', (e) => {
                const cardName = e.target.getAttribute('data-card-name');
                this.pickCard(cardName);
            });
        });

        // Add event listeners for compare buttons
        const compareButtons = document.querySelectorAll('#pickOrderTable .btn-compare');
        compareButtons.forEach(button => {
            button.addEventListener('click', (e) => {
                const cardName = e.target.getAttribute('data-card-name');
                this.addCardToCompare(cardName);
            });
        });
    }

    addCardNameHoverListeners() {
        // Add event listeners for card name hover in pick order table
        this.addCardNameHoverListenersForTable('#pickOrderTable');
    }

    addCardNameHoverListenersForTable(tableSelector) {
        // Add event listeners for card name hover in specified table
        this.addCardNameHoverListenersForContainer(tableSelector);
    }

    addCardNameHoverListenersForContainer(containerSelector) {
        // Add event listeners for card name hover in specified container
        const cardNameElements = document.querySelectorAll(`${containerSelector} .card-name-hoverable`);
        cardNameElements.forEach(element => {
            // Check if device is mobile
            const isMobile = window.innerWidth <= 768 || 'ontouchstart' in window;
            
            element.addEventListener('mouseenter', (e) => {
                const cardName = e.target.getAttribute('data-card-name');
                const rect = e.target.getBoundingClientRect();
                const x = rect.right + 10 + window.scrollX; // Position to the right of the card name
                const y = rect.top + window.scrollY; // Account for scroll position
                this.showCardImage(cardName, x, y);
            });

            element.addEventListener('mouseleave', () => {
                this.hideCardImage();
            });

            // Add click listener for pick order table card names
            if (containerSelector === '#pickOrderTable') {
                element.addEventListener('click', (e) => {
                    const cardName = e.target.getAttribute('data-card-name');
                    
                    // On mobile, only show card image tooltip, don't pick the card
                    if (isMobile) {
                        e.preventDefault();
                        e.stopPropagation();
                        const rect = e.target.getBoundingClientRect();
                        const x = rect.left + window.scrollX;
                        const y = rect.bottom + 10 + window.scrollY;
                        this.showCardImage(cardName, x, y);
                        
                        // Hide tooltip after 3 seconds on mobile
                        setTimeout(() => {
                            this.hideCardImage();
                        }, 3000);
                    } else {
                        // On desktop, pick the card as usual
                        this.pickCard(cardName);
                    }
                });
            } else {
                // For other containers (deck, compare tables), only show tooltip on mobile click
                element.addEventListener('click', (e) => {
                    if (isMobile) {
                        e.preventDefault();
                        e.stopPropagation();
                        const cardName = e.target.getAttribute('data-card-name');
                        const rect = e.target.getBoundingClientRect();
                        const x = rect.left + window.scrollX;
                        const y = rect.bottom + 10 + window.scrollY;
                        this.showCardImage(cardName, x, y);
                        
                        // Hide tooltip after 3 seconds on mobile
                        setTimeout(() => {
                            this.hideCardImage();
                        }, 3000);
                    }
                });
            }
        });
    }

    getRatingClass(rating) {
        if (rating >= 70) return 'rating-high';
        if (rating >= 50) return 'rating-medium';
        return 'rating-low';
    }

    async showAddCardModal() {
        if (!this.cardData) {
            alert('Please select a set first.');
            return;
        }

        // Ensure ratings are calculated before showing the modal
        if (!this.cardData[0]?.rating && this.model) {
            try {
                // Calculate ratings for all cards if they haven't been calculated yet
                const currentRatings = await this.getCardRatings(this.collection);
                const p1p1Ratings = await this.getCardRatings({});
                
                this.cardData.forEach((card, index) => {
                    card.rating = currentRatings[index] || 50;
                    card.p1p1_rating = p1p1Ratings[index] || 50;
                    card.synergy = (currentRatings[index] || 50) - (p1p1Ratings[index] || 50);
                });
            } catch (error) {
                console.error('Error calculating ratings for modal:', error);
            }
        }

        const modal = document.getElementById('addCardModal');
        modal.style.display = 'block';
        
        // Clear search input and reset selection when modal opens
        document.getElementById('cardSearch').value = '';
        this.selectedSearchIndex = -1;
        
        // Track modal opened
        gtag('event', 'find_card_modal_opened', {
            'event_category': 'Draft Assistant',
            'event_label': 'Find Card'
        });
        
        // Show initial cards and focus on search input
        this.showInitialCards();
        document.getElementById('cardSearch').focus();
    }

    showInitialCards() {
        const cardNames = this.cardData.map(card => card.name).sort();
        const resultsContainer = document.getElementById('searchResults');
        resultsContainer.innerHTML = '';

        // Reset selection when showing initial cards
        this.selectedSearchIndex = -1;

        if (cardNames.length === 0) {
            resultsContainer.innerHTML = '<div class="search-result-item">No cards found in this set.</div>';
            return;
        }

        // Show all cards alphabetically (unaffected by filter)
        const initialCards = cardNames;
        
        // Store initial cards for keyboard navigation
        this.currentSearchResults = initialCards.map(cardName => 
            this.cardData.find(c => c.name === cardName)
        );
        
        initialCards.forEach(cardName => {
            const card = this.cardData.find(c => c.name === cardName);
            const item = document.createElement('div');
            item.className = 'search-result-item';
            item.setAttribute('data-color', card.color_identity);
            item.innerHTML = `
                <div class="search-result-content">
                    <div class="card-name card-name-hoverable" data-card-name="${this.escapeHtmlAttribute(cardName)}">${cardName}</div>
                    <div class="card-rarity">${this.getRarityAbbreviation(card.rarity)}</div>
                    <div class="card-rating">${card.rating ? card.rating.toFixed(1) : 'N/A'}</div>
                </div>
                <div class="search-result-buttons">
                    <button class="btn btn-compare" data-card-name="${this.escapeHtmlAttribute(cardName)}">Compare</button>
                    <button class="btn btn-pick" data-card-name="${this.escapeHtmlAttribute(cardName)}">Pick</button>
                </div>
            `;
            
            // Add event listener for compare button
            const compareButton = item.querySelector('.btn-compare');
            compareButton.addEventListener('click', (e) => {
                e.stopPropagation(); // Prevent row click
                this.addCardToCompare(cardName);
            });
            
            // Add event listener for pick button
            const pickButton = item.querySelector('.btn-pick');
            pickButton.addEventListener('click', (e) => {
                e.stopPropagation(); // Prevent row click
                this.addCardToCollection(cardName);
                document.getElementById('addCardModal').style.display = 'none';
            });
            
            resultsContainer.appendChild(item);
        });
        
        // Add hover listeners for card names in initial search results
        this.addCardNameHoverListenersForContainer('#searchResults');
    }

    searchCards(query) {
        if (!this.cardData) return;

        // Reset selection when search changes
        this.selectedSearchIndex = -1;

        // If query is empty, show initial cards
        if (!query.trim()) {
            this.showInitialCards();
            return;
        }

        let results = this.cardData.filter(card => 
            card.name.toLowerCase().includes(query.toLowerCase())
        );

        // Limit to 10 results
        results = results.slice(0, 10);
        
        // Store current results for keyboard navigation
        this.currentSearchResults = results;

        const resultsContainer = document.getElementById('searchResults');
        resultsContainer.innerHTML = '';

        if (results.length === 0) {
            resultsContainer.innerHTML = '<div class="search-result-item">No cards found</div>';
            return;
        }

        results.forEach(card => {
            const item = document.createElement('div');
            item.className = 'search-result-item';
            item.setAttribute('data-color', card.color_identity);
            item.innerHTML = `
                <div class="search-result-content">
                    <div class="card-name card-name-hoverable" data-card-name="${this.escapeHtmlAttribute(card.name)}">${card.name}</div>
                    <div class="card-rarity">${this.getRarityAbbreviation(card.rarity)}</div>
                    <div class="card-rating">${card.rating ? card.rating.toFixed(1) : 'N/A'}</div>
                </div>
                <div class="search-result-buttons">
                    <button class="btn btn-compare" data-card-name="${this.escapeHtmlAttribute(card.name)}">Compare</button>
                    <button class="btn btn-pick" data-card-name="${this.escapeHtmlAttribute(card.name)}">Pick</button>
                </div>
            `;
            
            // Add event listener for compare button
            const compareButton = item.querySelector('.btn-compare');
            compareButton.addEventListener('click', (e) => {
                e.stopPropagation(); // Prevent row click
                this.addCardToCompare(card.name);
            });
            
            // Add event listener for pick button
            const pickButton = item.querySelector('.btn-pick');
            pickButton.addEventListener('click', (e) => {
                e.stopPropagation(); // Prevent row click
                this.addCardToCollection(card.name);
                document.getElementById('addCardModal').style.display = 'none';
            });
            
            resultsContainer.appendChild(item);
        });
        
        // Add hover listeners for card names in search results
        this.addCardNameHoverListenersForContainer('#searchResults');
    }

    addCardToCollection(cardName) {
        if (this.collection[cardName] === undefined) {
            this.collection[cardName] = 1;
        } else {
            this.collection[cardName]++;
        }
        
        // Track card pick
        gtag('event', 'card_picked', {
            'event_category': 'Draft Assistant',
            'event_label': cardName,
            'set': this.currentSet,
            'value': 1
        });
        
        // Clear compare collection when deck changes
        this.compareCollection = {};
        this.updateCompareTable();
        this.hideCompareSectionIfEmpty();
        
        // Update deck table
        this.updateDeckTable();
        
        // Scroll to deck section
        this.scrollToDeckSection();
        
        // this.updateCollectionTable(); // No longer needed
        this.applyFilters(); // Use filters instead of updatePickOrder
    }

    addCardToCompare(cardName) {
        // Check if card is already being compared
        if (this.compareCollection[cardName]) {
            // Show feedback that card is already being compared
            console.log(`${cardName} is already being compared`);
            return; // Don't add duplicate
        }
        
        // Add card to compare collection (only one instance per card)
        this.compareCollection[cardName] = true;
        
        // Update compare table
        this.updateCompareTable();
        
        // Show compare section
        this.showCompareSection();
        
        // Scroll to compare section
        this.scrollToCompareSection();
        
        // Clear search input for next search
        this.clearSearchInput();
    }

    removeCardFromCompare(cardName) {
        delete this.compareCollection[cardName];
        
        // Update compare table
        this.updateCompareTable();
        
        // Hide compare section if empty
        this.hideCompareSectionIfEmpty();
    }

    pickCardFromCompare(cardName) {
        // Add card to deck collection (this will clear compare collection)
        this.addCardToCollection(cardName);
        
        // Update deck table
        this.updateDeckTable();
        
        // Note: addCardToCollection already handles changing button mode
    }

    updateCompareTable() {
        const tbody = document.querySelector('#compareTable tbody');
        if (!tbody) return;
        
        tbody.innerHTML = '';
        
        const compareCards = Object.keys(this.compareCollection);
        
        if (compareCards.length === 0) {
            tbody.innerHTML = '<tr><td colspan="3">No cards to compare</td></tr>';
            return;
        }
        
        // Sort compare cards by rating (highest to lowest)
        const sortedCompareCards = compareCards
            .map(cardName => {
                const card = this.cardData.find(c => c.name === cardName);
                return { cardName, card, rating: card?.rating || 0 };
            })
            .filter(item => item.card) // Filter out cards not found in cardData
            .sort((a, b) => b.rating - a.rating); // Sort by rating descending
        
        sortedCompareCards.forEach(({ cardName, card }) => {
            const row = document.createElement('tr');
            row.setAttribute('data-color', card.color_identity);
            row.innerHTML = `
                <td><span class="card-name-hoverable" data-card-name="${this.escapeHtmlAttribute(cardName)}">${cardName}</span></td>
                <td class="rating ${this.getRatingClass(card.rating)}">${card.rating ? card.rating.toFixed(1) : 'N/A'}</td>
                <td>
                    <button class="btn btn-pick" data-card-name="${this.escapeHtmlAttribute(cardName)}">Pick</button>
                </td>
            `;
            tbody.appendChild(row);
        });
        
        // Add event listeners for pick buttons in compare table
        const pickButtons = document.querySelectorAll('#compareTable .btn-pick');
        pickButtons.forEach(button => {
            button.addEventListener('click', (e) => {
                const cardName = e.target.getAttribute('data-card-name');
                this.pickCardFromCompare(cardName);
            });
        });
        
        // Add hover listeners for card names in compare table
        this.addCardNameHoverListenersForTable('#compareTable');
    }

    showCompareSection() {
        const compareSection = document.getElementById('compareSection');
        if (compareSection) {
            compareSection.style.display = 'block';
        }
    }

    scrollToCompareSection() {
        const compareSection = document.getElementById('compareSection');
        if (compareSection) {
            compareSection.scrollIntoView({ 
                behavior: 'smooth', 
                block: 'start',
                inline: 'nearest'
            });
        }
    }

    scrollToDeckSection() {
        const deckSection = document.querySelector('.deck-section');
        if (deckSection) {
            // Use a small timeout to ensure DOM updates are complete
            setTimeout(() => {
                deckSection.scrollIntoView({ 
                    behavior: 'smooth', 
                    block: 'start',
                    inline: 'nearest'
                });
            }, 100);
        }
    }

    hideCompareSectionIfEmpty() {
        if (Object.keys(this.compareCollection).length === 0) {
            const compareSection = document.getElementById('compareSection');
            if (compareSection) {
                compareSection.style.display = 'none';
            }
        }
    }

    pickCard(cardName) {
        // Find card and add to collection and update tables
        this.addCardToCollection(cardName);
        
        // Show feedback
        console.log(`Picked: ${cardName}`);
        
        // Clear compare collection when picking
        this.compareCollection = {};
        this.updateCompareTable();
        this.hideCompareSectionIfEmpty();
        
        // The updatePickOrder() call in addCardToCollection will recalculate ratings
        // with the new collection, so the Rating and P1P1 Rating columns will now differ
    }

    removeCardFromCollection(cardName) {
        if (this.collection[cardName] === 1) {
            delete this.collection[cardName];
        } else if (this.collection[cardName] > 1) {
            this.collection[cardName]--;
        }
        
        // Clear compare collection when deck changes
        this.compareCollection = {};
        this.updateCompareTable();
        this.hideCompareSectionIfEmpty();
        
        // this.updateCollectionTable(); // No longer needed
        this.applyFilters(); // Use filters instead of updatePickOrder
        
        // Update deck table
        this.updateDeckTable();
    }

    updateDeckTable() {
        const tbody = document.querySelector('#deckTable tbody');
        if (!tbody) return;
        
        tbody.innerHTML = '';
        
        const deckCards = Object.entries(this.collection).filter(([_, count]) => count > 0);
        
        if (deckCards.length === 0) {
            tbody.innerHTML = '<tr><td colspan="4">No cards in deck</td></tr>';
            return;
        }
        
        // Sort deck cards by rating (highest to lowest) and add rating data
        const sortedDeckCards = deckCards
            .map(([cardName, count]) => {
                const card = this.cardData.find(c => c.name === cardName);
                return { cardName, count, card, rating: card?.rating || 0 };
            })
            .filter(item => item.card) // Filter out cards not found in cardData
            .sort((a, b) => b.rating - a.rating); // Sort by rating descending
        
        sortedDeckCards.forEach(({ cardName, count, card }) => {
            const row = document.createElement('tr');
            row.setAttribute('data-color', card.color_identity);
            row.innerHTML = `
                <td><span class="card-name-hoverable" data-card-name="${this.escapeHtmlAttribute(cardName)}">${cardName}</span></td>
                <td>${count}</td>
                <td class="rating ${this.getRatingClass(card.rating)}">${card.rating ? card.rating.toFixed(1) : 'N/A'}</td>
                <td>
                    <button class="btn btn-remove" data-card-name="${this.escapeHtmlAttribute(cardName)}">Remove</button>
                </td>
            `;
            tbody.appendChild(row);
        });
        
        // Add event listeners for remove buttons in deck table
        const removeButtons = document.querySelectorAll('#deckTable .btn-remove');
        removeButtons.forEach(button => {
            button.addEventListener('click', (e) => {
                const cardName = e.target.getAttribute('data-card-name');
                this.removeCardFromCollection(cardName);
            });
        });
        
        // Add hover listeners for card names in deck table
        this.addCardNameHoverListenersForTable('#deckTable');
    }

    clearCollection() {
        this.collection = {};
        this.applyFilters();
    }

    setClearDeckButtonMode(mode) {
        const clearDeckBtn = document.getElementById('newDraftBtn');
        if (clearDeckBtn) {
            clearDeckBtn.textContent = mode === 'restore' ? 'Restore Deck' : 'Clear Deck';
            clearDeckBtn.onclick = mode === 'restore' ? this.restoreDeck.bind(this) : this.clearDeck.bind(this);
        }
    }

    clearDeck() {
        // Track deck cleared (before clearing for accurate count)
        const cardsCleared = Object.keys(this.collection).length;
        
        // Clear current deck
        this.collection = {};
        this.compareCollection = {};
        this.updateDeckTable();
        this.updateCompareTable();
        this.hideCompareSectionIfEmpty();
        
        // Refresh the pick order table with new ratings based on empty collection
        this.applyFilters();
        
        gtag('event', 'clear_deck_clicked', {
            'event_category': 'Draft Assistant',
            'event_label': 'Clear Deck Clicked',
            'cards_cleared': cardsCleared
        });
        
        console.log('Deck cleared and pick order refreshed');
    }

    async importFromClipboard() {
        if (!this.cardData || !this.currentSet) {
            alert('Please select a set first.');
            return;
        }

        try {
            const clipboardText = await navigator.clipboard.readText();
            if (!clipboardText.trim()) {
                alert('Clipboard is empty.');
                return;
            }

            // Clear the deck first
            this.clearDeck();

            // Parse clipboard text and add cards
            this.parseAndAddCardsFromText(clipboardText);

            // Track clipboard import
            gtag('event', 'clipboard_import', {
                'event_category': 'Draft Assistant',
                'event_label': 'Clipboard Import',
                'set': this.currentSet,
                'value': 1
            });

        } catch (error) {
            console.error('Error reading clipboard:', error);
            alert('Unable to read from clipboard. Please make sure you have copied text to your clipboard and that your browser supports clipboard access.');
        }
    }

    parseAndAddCardsFromText(text) {
        const lines = text.split('\n');
        let cardsAdded = 0;
        let cardsNotFound = [];

        for (const line of lines) {
            const trimmedLine = line.trim();
            if (!trimmedLine) continue;

            // Skip lines that are likely headers or non-card lines
            if (trimmedLine.toLowerCase().includes('pack ') || 
                trimmedLine.toLowerCase().includes('deck') || 
                trimmedLine.toLowerCase().includes('sideboard')) {
                continue;
            }

            // Parse line for card name and quantity
            const { cardName, quantity } = this.parseCardLine(trimmedLine);
            
            if (cardName) {
                // Find card in current set data (case-insensitive)
                const foundCard = this.cardData.find(card => 
                    card.name.toLowerCase() === cardName.toLowerCase()
                );

                if (foundCard) {
                    // Add the card(s) to collection
                    if (this.collection[foundCard.name] === undefined) {
                        this.collection[foundCard.name] = quantity;
                    } else {
                        this.collection[foundCard.name] += quantity;
                    }
                    cardsAdded += quantity;
                } else {
                    cardsNotFound.push(cardName);
                }
            }
        }

        // Update UI
        this.updateDeckTable();
        this.applyFilters();
        
        // Scroll to deck section to show imported cards
        this.scrollToDeckSection();

        // Show results
        let message;
        if (cardsAdded === 0) {
            message = `No cards were imported from clipboard.\n\nCards can be imported in most decklist formats, for example:\n2 Lightning Bolt (M21) 162\nShock\n3 Volcanic Hammer`;
            if (cardsNotFound.length > 0) {
                message += `\n\nCards not found in current set (${this.currentSet}):\n` + 
                          cardsNotFound.slice(0, 10).join('\n');
                if (cardsNotFound.length > 10) {
                    message += `\n... and ${cardsNotFound.length - 10} more`;
                }
            }
        } else {
            message = `Import complete. Added ${cardsAdded} cards to deck.`;
            if (cardsNotFound.length > 0) {
                message += `\n\nCards not found in current set (${this.currentSet}):\n` + 
                          cardsNotFound.slice(0, 10).join('\n');
                if (cardsNotFound.length > 10) {
                    message += `\n... and ${cardsNotFound.length - 10} more`;
                }
            }
        }
        
        alert(message);
        console.log('Import complete:', { cardsAdded, cardsNotFound });
    }

    parseCardLine(line) {
        // Remove common prefixes and suffixes that aren't part of card names
        line = line.trim();
        
        // Pattern 1: Number + Card Name (e.g., "1 Perilous Snare (DFT) 23", "2 Lightning Bolt")
        let match = line.match(/^(\d+)\s+(.+?)(?:\s+\([A-Z0-9]+\))?(?:\s+\d+)?$/);
        if (match) {
            const quantity = parseInt(match[1]);
            let cardName = match[2].trim();
            
            // Remove set codes and numbers at the end
            cardName = cardName.replace(/\s+\([A-Z0-9]+\)\s*\d*$/, '');
            cardName = cardName.replace(/\s+\d+$/, '');
            
            return { cardName: cardName.trim(), quantity };
        }

        // Pattern 2: Just card name (e.g., "Thopter Fabricator", "Transit Mage")
        // Check if it looks like a card name (doesn't start with number, isn't empty)
        if (line && !line.match(/^\d/)) {
            let cardName = line;
            
            // Remove set codes and numbers at the end
            cardName = cardName.replace(/\s+\([A-Z0-9]+\)\s*\d*$/, '');
            cardName = cardName.replace(/\s+\d+$/, '');
            
            return { cardName: cardName.trim(), quantity: 1 };
        }

        return { cardName: null, quantity: 0 };
    }

    getRarityAbbreviation(rarity) {
        // Handle special rarity cards
        if (rarity.toLowerCase() === 'special') {
            return 'Mythic'; // Show as Mythic for special cards
        }
        
        switch (rarity.toLowerCase()) {
            case 'mythic':
                return 'Mythic';
            case 'rare':
                return 'Rare';
            case 'uncommon':
                return 'Uncommon';
            case 'common':
                return 'Common';
            default:
                return rarity;
        }
    }

    getRarityClass(rarity) {
        // Group special rarity cards with mythic for styling
        if (rarity.toLowerCase() === 'mythic' || rarity.toLowerCase() === 'special') {
            return 'mythic';
        }
        return rarity.toLowerCase();
    }

    clearSearchInput() {
        const cardSearch = document.getElementById('cardSearch');
        if (cardSearch) {
            cardSearch.value = '';
            // Reset search selection when clearing
            this.selectedSearchIndex = -1;
            // Show initial cards after clearing
            this.showInitialCards();
        }
    }

    handleSearchKeyboard(event) {
        const resultsContainer = document.getElementById('searchResults');
        const searchItems = resultsContainer.querySelectorAll('.search-result-item');
        
        if (searchItems.length === 0) return;
        
        switch (event.key) {
            case 'ArrowDown':
                event.preventDefault();
                this.selectedSearchIndex = Math.min(this.selectedSearchIndex + 1, searchItems.length - 1);
                this.updateSearchSelection(searchItems);
                break;
                
            case 'ArrowUp':
                event.preventDefault();
                this.selectedSearchIndex = Math.max(this.selectedSearchIndex - 1, 0);
                this.updateSearchSelection(searchItems);
                break;
                
            case 'Enter':
                event.preventDefault();
                if (this.selectedSearchIndex >= 0 && this.selectedSearchIndex < this.currentSearchResults.length) {
                    const selectedCard = this.currentSearchResults[this.selectedSearchIndex];
                    this.addCardToCompare(selectedCard.name);
                    // Note: clearSearchInput() in addCardToCompare() will handle clearing and resetting selection
                }
                break;
                
            case 'Escape':
                // Close modal on escape
                document.getElementById('addCardModal').style.display = 'none';
                this.selectedSearchIndex = -1;
                break;
        }
    }

    updateSearchSelection(searchItems) {
        // Remove previous selection
        searchItems.forEach(item => {
            item.classList.remove('search-result-selected');
        });
        
        // Add selection to current item
        if (this.selectedSearchIndex >= 0 && this.selectedSearchIndex < searchItems.length) {
            searchItems[this.selectedSearchIndex].classList.add('search-result-selected');
            // Scroll into view if needed
            searchItems[this.selectedSearchIndex].scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
    }
}

// Initialize the application
let draftingAssistant;
document.addEventListener('DOMContentLoaded', async () => {
    try {
        console.log('DOMContentLoaded fired, creating DraftingAssistant');
        draftingAssistant = new DraftingAssistant();
        console.log('DraftingAssistant created, calling initializeEventListeners');
        await draftingAssistant.initializeEventListeners();
        console.log('Initialization complete');
    } catch (error) {
        console.error('Error during initialization:', error);
    }
});
