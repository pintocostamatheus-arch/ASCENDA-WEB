/* ============================================
   MAIN APPLICATION CONTROLLER
   ============================================ */
window.App = {
    selectedFood: null,
    lastWaterAmount: 0,
    weightChartPeriod: '30',
    symptomsChartPeriod: '30',
    injectionChartPeriod: 'all',
    medicationLevelCard: null,
    customSymptomTags: [],
    currentSymptomEditing: null,
    symptomValues: {},
    showAllWeights: false,

    SYMPTOM_ICONS: {
        nausea: '🤢',
        constipation: '💩',
        diarrhea: '🏃‍♂️',
        heartburn: '🔥',
        fatigue: '😴',
        headache: '💆‍♂️',
        anxiety: '😰'
    },

    _initialized: false,

    init() {
        if (this._initialized) return;
        this._initialized = true;

        // Global Exports
        window.App = this;
        window.Chart = Chart; // Make Chart.js globally available

        // Auto-refresh when opening PWA on a new day
        window.lastActiveDate = DateService.today();
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') {
                const today = DateService.today();
                if (window.lastActiveDate !== today) {
                    console.log('New day detected, reloading PWA to reset daily data...');
                    window.location.reload();
                }
                // Re-agenda notificações ao reabrir o app
                if (window.NotificationService) NotificationService.scheduleAll();
            }
        });

        // Retry sync ao reconectar à internet
        window.addEventListener('online', () => {
            if (!AuthService.isLoggedIn()) return;
            console.log('App: conexão restaurada, sincronizando...');
            StorageService.loadFromCloud()
                .then(() => {
                    if (window.Router) App.refreshTab(Router.currentTab || 'hoje');
                })
                .catch(e => console.warn('App: sync pós-reconexão falhou:', e));
        });

        // Inicializa controller de notificações
        if (this.initNotifications) this.initNotifications();

        // Bind Cronograma Button
        const btnCronograma = document.getElementById('btn-hero-setup');
        if (btnCronograma) {
            btnCronograma.onclick = () => this.scrollToSchedule();
        }

        // 1. Initialize router
        if (window.Router) Router.init();

        // 2. Initialize UI (Theme + Header) - PRIORITY
        this.initTheme();
        UI.updateHeader();

        // 3. Set up event listeners
        this.bindEvents();

        // 4. Initialize Instructions Tab Logic
        if (this.initInstructionsTab) this.initInstructionsTab();

        // 5. Initialize Weight Chart Filters
        this.initWeightChartFilters();

        // 6. Load initial data (Safely)
        try {
            // Default date inputs
            const today = DateService.today();
            const dateInputs = ['weight-date', 'injection-date', 'measure-date', 'modal-photo-date'];
            dateInputs.forEach(id => {
                const el = document.getElementById(id);
                if (el) el.value = today;
            });
            const timeEl = document.getElementById('injection-time-reg');
            if (timeEl) timeEl.value = new Date().toTimeString().slice(0, 5);

            // 7. Migrate legacy Base64 photos to IndexedDB (runs once, non-blocking)
            if (window.PhotoStorageService && window.JourneyService) {
                PhotoStorageService.open().then(() => JourneyService.migratePhotos());
            }

            // O refreshTab oficial foi delegado para AuthService._onSignIn para evitar
            // renderizações prematuras ou pisões por cima da tela de segurança.
        } catch (e) {
            console.error('Error loading initial data:', e);
            UI.toast('Erro ao carregar dados iniciais', 'error');
        }

        // Hide splash after load
        setTimeout(() => {
            const splash = document.getElementById('splash-screen');
            if (splash) splash.classList.add('hidden');

            // SOMENTE LIBERA O APP QUANDO O LOGIN CONFIRMAR VIA _onSignIn (AuthService)
            // Remover as chamadas precoces a app.classList.remove() e refreshTab() daqui.
        }, 200);

        // More Modal Logic
        const btnOpenMore = document.getElementById('btn-open-more-modal');
        const moreModal = document.getElementById('more-modal');

        if (btnOpenMore && moreModal) {
            btnOpenMore.addEventListener('click', (e) => {
                e.stopPropagation();
                moreModal.hidden = false;
            });

            moreModal.addEventListener('click', (e) => {
                if (e.target === moreModal) moreModal.hidden = true;
            });

            document.querySelectorAll('.more-card').forEach(card => {
                card.addEventListener('click', () => {
                    const tab = card.dataset.navigate;
                    moreModal.hidden = true;
                    Router.navigate(tab);
                });
            });
        }

        // Load profile into form
        this.loadProfileForm();

        // Modal close handlers
        const modalClose = document.getElementById('modal-close');
        if (modalClose) modalClose.onclick = () => UI.hideModal();
        const modalOverlay = document.getElementById('modal-overlay');
        if (modalOverlay) modalOverlay.onclick = (e) => {
            if (e.target === e.currentTarget) UI.hideModal();
        };

        // Check for first run delegated to AuthService._onSignIn AFTER cloud load
    },

    // Wizard State
    currentWizardStep: 1,

    initTheme() {
        const saved = localStorage.getItem('monjaro_theme') || 'light';
        document.documentElement.setAttribute('data-theme', saved);

        const updateTheme = (newTheme) => {
            document.documentElement.setAttribute('data-theme', newTheme);
            localStorage.setItem('monjaro_theme', newTheme);
            if (Router.currentTab) this.refreshTab(Router.currentTab);
        };

        UI.setClick('theme-toggle', () => {
            const current = document.documentElement.getAttribute('data-theme');
            updateTheme(current === 'dark' ? 'light' : 'dark');
        });

        document.querySelectorAll('.theme-option').forEach(btn => {
            btn.onclick = () => updateTheme(btn.dataset.theme);
        });

        this.setTheme = updateTheme;

        // Theme Dropdown Logic
        const selector = document.getElementById('theme-selector');
        const btn = document.getElementById('theme-toggle-btn');
        if (selector && btn) {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                selector.classList.toggle('active');
            });
            document.addEventListener('click', (e) => {
                if (!selector.contains(e.target)) selector.classList.remove('active');
            });
        }
    },

    bindEvents() {
        // Weight (with loading state)
        UI.setClick('btn-save-weight', () => UI.withLoading(document.getElementById('btn-save-weight'), async () => { this.saveWeight(); await new Promise(r => setTimeout(r, 100)); }));
        UI.setClick('btn-register-weight', () => Router.navigate('peso'));

        // Chart filters
        document.querySelectorAll('.filter-btn[data-period]').forEach(btn => {
            btn.onclick = (e) => {
                e.preventDefault();
                this.handleChartFilter(btn);
            };
        });

        // Nutrition
        const foodInput = document.getElementById('meal-food');
        if (foodInput) {
            foodInput.oninput = () => this.handleFoodSearch(foodInput.value);
            foodInput.onblur = () => setTimeout(() => document.getElementById('food-autocomplete')?.classList.remove('show'), 200);
        }
        UI.setEvent('meal-quantity', 'input', () => this.updateProteinPreview());
        UI.setEvent('meal-unit', 'change', () => this.updateProteinPreview());
        UI.setClick('btn-add-meal', () => UI.withLoading(document.getElementById('btn-add-meal'), async () => { this.addMeal(); await new Promise(r => setTimeout(r, 100)); }));

        // Water
        document.querySelectorAll('.btn-water[data-amount]').forEach(btn => {
            btn.onclick = () => this.addWater(parseInt(btn.dataset.amount));
        });
        document.addEventListener('click', (e) => {
            const btn = e.target.closest('.btn-water-sm');
            if (btn) {
                const amount = parseInt(btn.dataset.amount);
                NutritionService.addWater(amount);
                this.refreshNutritionTab();
                UI.toast(`Adicionado: ${amount}ml`);
            }
        });
        UI.setClick('btn-water-undo', () => this.undoWater());
        UI.setClick('btn-add-custom-food', () => this.showAddFoodModal());

        // Symptoms
        UI.setClick('btn-save-symptoms', () => UI.withLoading(document.getElementById('btn-save-symptoms'), async () => { this.saveSymptoms(); await new Promise(r => setTimeout(r, 100)); }));
        UI.setClick('btn-add-custom-symptom', () => this.addCustomSymptomRow());

        // Injections
        UI.setClick('btn-save-schedule', () => this.saveInjectionSchedule());
        UI.setClick('btn-register-injection', () => this.registerInjection());

        const btnHeroRegister = document.getElementById('btn-hero-register');
        if (btnHeroRegister) btnHeroRegister.onclick = () => {
            try {
                if (window.InjectionsController && InjectionsController.openRegisterModal) {
                    InjectionsController.openRegisterModal();
                } else if (this.openRegisterModal) {
                    this.openRegisterModal();
                } else {
                    const m = document.getElementById('modal-register-injection');
                    if (m) { m.hidden = false; m.style.display = 'flex'; m.classList.add('active'); }
                }
            } catch (e) {
                console.error("btnHeroRegister error:", e);
                UI.toast("Erro ao abrir modal: " + e.message, "error");
                // Fallback seguro
                const m = document.getElementById('modal-register-injection');
                if (m) { m.hidden = false; m.style.display = 'flex'; m.classList.add('active'); }
            }
        };
        UI.setClick('btn-close-register-modal', () => {
            const modal = document.getElementById('modal-register-injection');
            if (modal) modal.hidden = true;
        });
        UI.setClick('btn-confirm-injection', () => UI.withLoading(document.getElementById('btn-confirm-injection'), async () => { this.registerInjection(); await new Promise(r => setTimeout(r, 100)); }));

        // Journey
        const photoInput = document.getElementById('photo-input');
        if (photoInput) photoInput.onchange = (e) => this.handlePhotoUpload(e);
        UI.setClick('btn-save-measurements', () => this.saveMeasurements());
        UI.setClick('btn-add-milestone', () => this.showMilestoneModal());

        // Profile
        UI.setClick('btn-save-profile', () => this.saveProfile());
        const notifyToggle = document.getElementById('notification-enabled');
        if (notifyToggle) notifyToggle.onchange = (e) => this.toggleNotifications(e.target.checked);

        // Backup
        UI.setClick('btn-export-json', () => this.exportJSON());
        UI.setClick('btn-export-csv', () => this.exportCSV());
        UI.setClick('btn-export-pdf', () => this.exportPDF());
        UI.setClick('btn-select-import', () => document.getElementById('import-file')?.click());
        const inputImport = document.getElementById('import-file');
        if (inputImport) inputImport.onchange = (e) => this.handleImportFile(e);
        UI.setClick('btn-import-data', () => this.importData());
        UI.setClick('btn-reset-all', () => this.resetAll());


        this.bindProfileRedesign();
    },

    bindProfileRedesign() {
        const medToggle = document.getElementById('profile-medication-toggle');
        const medSelect = document.getElementById('profile-medication');
        if (medToggle && medSelect) {
            medToggle.checked = (medSelect.value === 'yes');
            medToggle.addEventListener('change', function () {
                medSelect.value = this.checked ? 'yes' : 'no';
                UI.toast('Medicamento: ' + (this.checked ? 'Sim' : 'Não'));
            });
        }
        const nameInput = document.getElementById('profile-name');
        if (nameInput) {
            nameInput.addEventListener('input', function () {
                const val = this.value || 'você';
                document.getElementById('header-name').textContent = val;
                const avatar = document.getElementById('profile-avatar');
                if (avatar) avatar.textContent = val.charAt(0).toUpperCase();
            });
        }
    },

    openRegisterFromHoje() {
        const btn = document.getElementById('btn-hero-register');
        if (btn) btn.click();
    },

    openScheduleFromHoje() {
        if (window.Router) Router.navigate('injecoes');
        setTimeout(() => { if (this.scrollToSchedule) this.scrollToSchedule(); }, 250);
    },

    refreshTab(tab) {
        const today = DateService.today();
        const todayEl = document.getElementById('today-date');
        if (todayEl) todayEl.textContent = DateService.format(today, 'long');

        switch (tab) {
            case 'hoje': this.refreshDashboard(); break;
            case 'peso': this.refreshWeightTab(); break;
            case 'nutricao': this.refreshNutritionTab(); break;
            case 'injecoes': this.refreshInjectionsTab(); break;
            case 'sintomas': this.refreshSymptomsTab(); break;
            case 'jornada': this.refreshJourneyTab(); break;
            case 'relatorios': this.refreshReportTab(); break;
            case 'ajuda': this.refreshHelpTab(); break;
            case 'boaspraticas': this.refreshBoasPraticasTab(); break;
            case 'perfil': this.loadProfileForm(); break;
            case 'backup': this.refreshBackupTab(); break;
        }
    },

    refreshDashboard() {
        try {
            const profile = ProfileService.get() || {};
            const latest = WeightService.getLatest();
            const nutrition = NutritionService.getToday() || { protein: 0, water: 0, fiber: 0 };

            // Header
            const elGreeting = document.getElementById('header-user-name');
            if (elGreeting && profile.name) elGreeting.textContent = profile.name;
            const elProfileName = document.getElementById('profile-name-display');
            if (elProfileName && profile.name) elProfileName.textContent = profile.name;

            // Weight
            if (latest) {
                const elWeight = document.getElementById('today-weight');
                if (elWeight) elWeight.innerHTML = `${latest.weightKg.toFixed(1)} <span class="unit">kg</span>`;
                const elBmi = document.getElementById('today-bmi');
                if (elBmi) elBmi.textContent = latest.bmi.toFixed(1);

                // BMI Redesign Logic
                const bmiCat = WeightService.getBMICategory(latest.bmi);
                const elCat = document.getElementById('bmi-category');
                if (elCat) elCat.textContent = bmiCat.text.toUpperCase();

                const elStageBadge = document.getElementById('bmi-stage-badge');
                if (elStageBadge) {
                    let stageText = '';
                    let stageClass = '';
                    if (latest.bmi < 18.5) { stageText = 'Abaixo do Peso'; stageClass = 'underweight'; }
                    else if (latest.bmi < 25) { stageText = 'Peso Normal'; stageClass = 'normal'; }
                    else if (latest.bmi < 30) { stageText = 'Sobrepeso'; stageClass = 'overweight'; }
                    else if (latest.bmi < 35) { stageText = 'Obesidade Grau I'; stageClass = 'obese-1'; }
                    else if (latest.bmi < 40) { stageText = 'Obesidade Grau II'; stageClass = 'obese-2'; }
                    else { stageText = 'Obesidade Grau III'; stageClass = 'obese-3'; }
                    elStageBadge.textContent = stageText.toUpperCase();
                    elStageBadge.className = 'bmi-stage-badge ' + stageClass;
                }

                const elIndicator = document.getElementById('bmi-indicator');
                if (elIndicator) {
                    let normalizedPos = 0;
                    if (latest.bmi < 18.5) normalizedPos = (latest.bmi / 18.5) * 37; // blue (0-18.5)
                    else if (latest.bmi < 25) normalizedPos = 37 + ((latest.bmi - 18.5) / 6.5) * 13; // green (18.5-25)
                    else if (latest.bmi < 30) normalizedPos = 50 + ((latest.bmi - 25) / 5) * 10; // yellow (25-30)
                    else if (latest.bmi < 35) normalizedPos = 60 + ((latest.bmi - 30) / 5) * 10; // orange (30-35)
                    else if (latest.bmi < 40) normalizedPos = 70 + ((latest.bmi - 35) / 5) * 10; // red (35-40)
                    else normalizedPos = 80 + Math.min(20, ((latest.bmi - 40) / 10) * 20); // dark red
                    elIndicator.style.left = `${normalizedPos}%`;
                }

                // Weight Change & Goal
                const weights = WeightService.getAll();
                const elChange = document.getElementById('today-weight-change');
                const elGoal = document.getElementById('today-weight-goal');

                if (elChange && weights.length >= 2) {
                    const prev = weights[weights.length - 2];
                    const diff = latest.weightKg - prev.weightKg;
                    const sign = diff > 0 ? '+' : '';
                    elChange.textContent = `${sign}${(diff || 0).toFixed(1)} kg`;
                    // Ensure visibility
                    elChange.style.opacity = '1';
                } else if (elChange) {
                    elChange.textContent = '-';
                }

                if (elGoal && profile.weightGoalKg) {
                    elGoal.textContent = `${profile.weightGoalKg} kg`;
                }

                // Progresso até a meta (redesign 2026)
                const startKg = parseFloat(profile.startWeight) || (weights[0] && weights[0].weightKg);
                const goalKg = parseFloat(profile.weightGoalKg || profile.targetWeight);
                const elProg = document.getElementById('today-weight-progress');
                const elStart = document.getElementById('today-weight-start');
                const elPct = document.getElementById('today-weight-pct');
                if (startKg && goalKg && startKg !== goalKg) {
                    const pct = Math.max(0, Math.min(100, ((startKg - latest.weightKg) / (startKg - goalKg)) * 100));
                    if (elProg) elProg.style.width = `${pct.toFixed(0)}%`;
                    if (elStart) elStart.textContent = `Início ${startKg.toFixed(1)} kg`;
                    if (elPct) elPct.textContent = `${pct.toFixed(0)}% da meta`;
                } else {
                    if (elProg) elProg.parentElement.style.display = 'none';
                }

                // Curva recente de peso (últimos registros)
                const elSpark = document.getElementById('today-weight-spark');
                if (elSpark) {
                    const recent = weights.slice(-10).map(w => w.weightKg);
                    if (recent.length >= 2) {
                        const mn = Math.min(...recent), mx = Math.max(...recent);
                        const span = (mx - mn) || 1;
                        const pts = recent.map((v, i) => `${(i / (recent.length - 1) * 100).toFixed(1)},${(4 + (1 - (v - mn) / span) * 32).toFixed(1)}`);
                        elSpark.innerHTML = `<polyline points="${pts.join(' ')} 100,40 0,40" class="ws-area"/><polyline points="${pts.join(' ')}" class="ws-line"/>`;
                    } else {
                        elSpark.innerHTML = '';
                    }
                }

                // IMC: quanto falta para a faixa saudável
                const elBmiHint = document.getElementById('bmi-hint');
                if (elBmiHint && profile.heightCm) {
                    const h = profile.heightCm / 100;
                    if (latest.bmi >= 25) {
                        const falta = latest.weightKg - 24.9 * h * h;
                        elBmiHint.textContent = `Faltam ${falta.toFixed(1)} kg para a faixa saudável`;
                    } else if (latest.bmi >= 18.5) {
                        elBmiHint.textContent = 'Dentro da faixa saudável';
                    } else {
                        elBmiHint.textContent = '';
                    }
                }
            }

            // Nutrition
            const protTarget = nutrition.proteinTarget || 100;
            const waterTarget = nutrition.waterMlTarget || 2500;
            const fiberTarget = nutrition.fiberTarget || 28;

            UI.updateProgress('protein-ring', nutrition.proteinConsumed || 0, protTarget);
            UI.updateProgress('water-ring', nutrition.waterMl || 0, waterTarget);
            UI.updateProgress('fiber-ring', nutrition.fiberG || 0, fiberTarget);

            // Synchronize numeric labels
            const setLabel = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };

            setLabel('protein-consumed', Math.round(nutrition.proteinConsumed || 0));
            setLabel('protein-goal', protTarget);

            setLabel('water-consumed', (nutrition.waterMl / 1000).toFixed(1));
            setLabel('water-goal', (waterTarget / 1000).toFixed(1));

            setLabel('fiber-consumed', Math.round(nutrition.fiberG || 0));
            setLabel('fiber-goal', fiberTarget);

            this.updateDashboardInjectionCard();
            this.renderHojeBento();
            this.renderMedicationLevel();
            this.renderWeightZoneInsight();
            this.renderEscalationSuggestion();
            this.renderDailyInsight();

            // Remove skeleton loading
            const tabHoje = document.getElementById('tab-hoje');
            if (tabHoje) tabHoje.classList.remove('skeleton-active');
        } catch (e) {
            console.error('Error refreshing dashboard:', e);
        }
    },

    // Redesign 2026: ciclo da dose e nível estimado dentro do card roxo
    renderHojeBento() {
        try {
            const elCycle = document.getElementById('dose-cycle');
            if (!elCycle) return;
            const last = window.DoseService ? DoseService.getLastInjection() : null;
            if (!last) { elCycle.hidden = true; return; }

            const schedule = DoseService.getSchedule();
            const interval = (schedule && schedule.intervalDays) ? parseInt(schedule.intervalDays) : 7;
            const lastDate = new Date((last.dateISO || last.date) + 'T12:00:00');
            const today = new Date(DateService.today() + 'T12:00:00');
            const elapsed = Math.max(0, Math.round((today - lastDate) / 86400000));
            const overdue = elapsed > interval;
            const filled = Math.min(elapsed, interval);

            let level = null;
            const data = window.MedicationLevelService ? MedicationLevelService.getCurrentLevel() : null;
            if (data) level = Math.max(0, Math.min(100, Math.round(data.level)));

            let html = '<div class="dc-track">';
            for (let i = 0; i < interval && i < 31; i++) {
                html += `<i class="${i < filled ? 'on' : ''}"></i>`;
            }
            html += '</div><div class="dc-label">';
            html += overdue ? `<span>Intervalo de ${interval} dias encerrado</span>` : `<span>Dia ${Math.max(1, elapsed)} de ${interval}</span>`;
            if (level !== null) html += `<span>Nível estimado ${level}%</span>`;
            html += '</div>';
            elCycle.innerHTML = html;
            elCycle.hidden = false;
        } catch (e) {
            console.warn('renderHojeBento:', e);
        }
    },

    renderDailyInsight() {
        if (!window.InsightService) return;
        const insight = InsightService.getInsight();
        if (!insight) return;
        const el = document.getElementById('card-daily-insight');
        const iconEl = document.getElementById('insight-icon');
        const titleEl = document.getElementById('insight-title');
        const textEl = document.getElementById('insight-text');
        if (!el || !iconEl || !titleEl || !textEl) return;

        iconEl.textContent = insight.icon;
        titleEl.textContent = insight.title;
        textEl.textContent = insight.text;

        el.className = 'card card-insight';
        if (insight.type) el.classList.add('insight-' + insight.type);
    },

    renderWeightZoneInsight() {
        if (!window.ClinicalService || !window.DoseService) return;

        const weights = WeightService.getAll();
        const lastInjection = DoseService.getLastInjection();
        const card = document.querySelector('.card-clinical-analysis');
        const badge = document.getElementById('efficacy-badge');
        const text = document.getElementById('clinical-analysis-text');
        const label = document.getElementById('clinical-label');
        const icon = document.getElementById('clinical-icon');

        if (!card || !badge || !text) return;

        // STRICT CHECK: Need at least 2 weights on DIFFERENT days + an injection
        const hasRealData = () => {
            if (weights.length < 2 || !lastInjection) return false;
            const uniqueDays = new Set(weights.map(w => w.dateISO.split('T')[0]));
            return uniqueDays.size >= 2;
        };

        if (!hasRealData()) {
            badge.textContent = 'AGUARDANDO';
            badge.className = 'badge';
            badge.style.backgroundColor = 'var(--text-muted)';
            badge.style.color = 'white';
            text.innerHTML = 'Insira pelo menos 2 registros de peso em dias diferentes e sua primeira aplicação para iniciar a análise.';
            if (label) label.textContent = 'Análise Clínica';
            if (icon) icon.style.color = 'var(--text-muted)';
            return;
        }

        // Calculate weeks on current dose
        const history = DoseService.getAll();
        let weeksOnDose = 1;
        if (history.length > 0) {
            const currentDose = lastInjection.doseMg;
            const sameDoseInjections = [...history].reverse().filter(i => i.doseMg === currentDose);
            if (sameDoseInjections.length > 0) {
                const firstOfDose = sameDoseInjections[sameDoseInjections.length - 1];
                const days = Math.floor((new Date(DateService.today()) - new Date(firstOfDose.dateISO)) / (1000 * 3600 * 24));
                weeksOnDose = Math.max(1, Math.ceil(days / 7));
            }
        }

        const analysis = ClinicalService.analyze(weights, lastInjection.doseMg, weeksOnDose);

        if (analysis) {
            badge.textContent = `${analysis.wwl} kg/sem`;
            badge.className = `badge badge-${analysis.zone.color}`;
            badge.style.backgroundColor = ''; // Reset inline style from empty state
            badge.style.color = '';
            text.textContent = analysis.reason;
            if (label) label.textContent = `Análise Clínica`;
            label && (label.title = analysis.zone.label);
            let zoneEl = document.getElementById('clinical-zone');
            if (!zoneEl && label) {
                zoneEl = document.createElement('span');
                zoneEl.id = 'clinical-zone';
                zoneEl.className = 'clinical-zone-v26';
                const box = document.createElement('span');
                box.className = 'clinical-titles-v26';
                label.insertAdjacentElement('beforebegin', box);
                box.appendChild(label);
                box.appendChild(zoneEl);
            }
            if (zoneEl) { zoneEl.textContent = analysis.zone.label; zoneEl.className = `clinical-zone-v26 tone-${analysis.zone.color}`; }
            const isGood = analysis.zone.color === 'success' || analysis.zone.color === 'info';
            if (icon) {
                icon.style.color = '';
                const use = icon.querySelector('use');
                if (use) use.setAttribute('href', isGood ? '#icon-check' : '#icon-alert-triangle');
            }
            const tile = document.getElementById('clinical-icon-tile');
            if (tile) tile.className = `clinical-icon-tile-v26 tone-${analysis.zone.color}`;

            card.hidden = false;
        }
    },

    renderEscalationSuggestion() {
        if (!window.DoseAnalysisService) return;

        const analysis = DoseAnalysisService.shouldConsiderEscalation();
        const badge = document.getElementById('injection-status-badge');

        if (analysis && analysis.shouldEscalate) {
            if (badge) {
                badge.textContent = 'AVALIE SUBIR DOSE';
                badge.className = 'status-badge-v10 badge-warning';
                badge.title = analysis.reason;
            }

            // Toast só 1x por sessão para não cansar o usuário
            if (!sessionStorage.getItem('escalation_toast_shown')) {
                UI.toast('Sugestão clínica: avalie ajuste de dose.', 'info');
                sessionStorage.setItem('escalation_toast_shown', '1');
            }
        }
    },


    resetAll() {
        UI.showModal(
            'Apagar Todos os Dados',
            `<div style="text-align:center; padding: 20px 0;">
                <div style="font-size: 3rem; margin-bottom: 16px;">🗑️</div>
                <p style="color: var(--text-secondary); line-height: 1.6; margin-bottom: 16px;">
                    Esta ação irá apagar <strong>PERMANENTEMENTE</strong> todos os seus dados:<br>
                    peso, refeições, injeções, sintomas, jornada, perfil e configurações.
                </p>
                <p style="color: #ef4444; font-size: 0.85rem; margin-bottom: 16px;">
                    ⚠️ Os dados também serão removidos da nuvem. Esta ação é <strong>irreversível</strong>.
                </p>
                <label style="display:flex; align-items:center; gap:10px; justify-content:center; cursor:pointer; font-size:0.9rem; color:var(--text-secondary);">
                    <input type="checkbox" id="chk-confirm-reset" style="width:18px;height:18px;cursor:pointer;">
                    Entendo que esta ação é irreversível
                </label>
            </div>`,
            [
                { text: 'Cancelar', class: 'btn-secondary', closeOnClick: true },
                {
                    text: 'Apagar Tudo',
                    class: 'btn-danger',
                    onClick: async () => {
                        const chk = document.getElementById('chk-confirm-reset');
                        if (!chk?.checked) {
                            UI.toast('Marque a caixa de confirmação para continuar.', 'warning');
                            return;
                        }
                        UI.toast('Apagando dados...', 'info');
                        try {
                            const user = await SupabaseService.getUser();
                            if (user) {
                                const tables = [
                                    'weights', 'nutrition', 'injections', 'symptoms',
                                    'injection_schedule', 'custom_foods', 'journey_milestones',
                                    'journey_measurements', 'journey_photos', 'push_subscriptions'
                                ];
                                for (const t of tables) {
                                    await SupabaseService.delete(t, { user_id: user.id });
                                }
                                await SupabaseService.update('profiles', {
                                    height_cm: null, birthdate: null,
                                    drug: null, notification_settings: null, onboarding_complete: false
                                }, { id: user.id });
                            }
                        } catch (e) {
                            console.warn('resetAll: erro ao apagar dados da nuvem:', e);
                        }
                        StorageService.clearAll();
                        localStorage.removeItem('monjaro_lgpd_consent');
                        if (window.AuthService) await AuthService.signOut();
                        location.reload();
                    }
                }
            ],
            () => {
                const footer = document.getElementById('modal-footer');
                if (footer) {
                    footer.style.justifyContent = 'center';
                    footer.querySelectorAll('.btn').forEach(b => b.style.minWidth = '120px');
                }
            }
        );
    },

    // --- Extracted Controllers ---
    // Nutrition      -> js/controllers/nutrition-controller.js
    // Weight         -> js/controllers/weight-controller.js
    // Profile        -> js/controllers/profile-controller.js
    // Help           -> js/controllers/help-controller.js
    // Injections     -> js/controllers/injections-controller.js
    // Symptoms       -> js/controllers/symptoms-controller.js
    // Journey        -> js/controllers/journey-controller.js
    // Onboarding     -> js/controllers/onboarding-controller.js
    // Reports        -> js/controllers/report-controller.js

    scrollToSchedule() {
        const el = document.getElementById("schedule-settings-details");
        if (el) el.scrollIntoView({ behavior: "smooth" });
    },

    showStorageDiag() {
        const keys = Object.keys(localStorage);
        let lines = [];
        let totalBytes = 0;
        keys.forEach(k => {
            const val = localStorage.getItem(k) || '';
            const bytes = val.length * 2;
            totalBytes += bytes;
            lines.push({ key: k, kb: bytes / 1024 });
        });
        lines.sort((a, b) => b.kb - a.kb);
        const totalKB = totalBytes / 1024;
        const totalMB = totalKB / 1024;
        const limitMB = 5;
        const pct = Math.min(100, (totalMB / limitMB * 100)).toFixed(0);

        let msg = `📦 Armazenamento local\n`;
        msg += `${'─'.repeat(32)}\n`;
        lines.forEach(l => {
            const bar = l.kb > 1 ? ` ◀ ${l.kb.toFixed(0)} KB` : '';
            msg += `${l.key.replace('monjaro_','')}: ${l.kb.toFixed(1)} KB${bar}\n`;
        });
        msg += `${'─'.repeat(32)}\n`;
        msg += `TOTAL: ${totalKB.toFixed(0)} KB de ~5120 KB (${pct}% usado)`;

        alert(msg);
    },

};

// ─── BOOTSTRAP: Auth → App Init → Cloud Sync ───────────────────
// Ordem correta:
//  1. Supabase init
//  2. Auth check (sessão existente?)
//  3a. Tem sessão → mostra app, inicia com dados locais (rápido),
//      depois puxa cloud em bg e atualiza a view
//  3b. Sem sessão → mostra tela de login
//  4. Marca _bootDone para que _onSignIn saiba que o boot terminou
// ─── LGPD: verifica consentimento antes de qualquer ação ─────────────────────
function _checkLgpdConsent() {
    const overlay = document.getElementById('modal-lgpd');
    if (!overlay) return;

    const chk = document.getElementById('chk-lgpd-accept');
    const btnAceitar = document.getElementById('btn-lgpd-aceitar');
    const btnRecusar = document.getElementById('btn-lgpd-recusar');

    // ── Bind handlers SEMPRE (funciona tanto no primeiro acesso quanto ao reabrir via Config)
    if (chk && btnAceitar && !btnAceitar._lgpdBound) {
        btnAceitar._lgpdBound = true; // evita duplicar listeners em chamadas repetidas

        chk.addEventListener('change', () => {
            btnAceitar.disabled = !chk.checked;
        });

        btnAceitar.addEventListener('click', () => {
            localStorage.setItem('monjaro_lgpd_consent', 'true');
            overlay.style.display = 'none';
            // Persiste consentimento na nuvem para não pedir novamente
            if (window.SupabaseService) {
                SupabaseService.getUser().then(user => {
                    if (user) SupabaseService.update('profiles', { lgpd_consent: true }, { id: user.id });
                }).catch(() => { });
            }
        });
    }

    if (btnRecusar && !btnRecusar._lgpdBound) {
        btnRecusar._lgpdBound = true;

        btnRecusar.addEventListener('click', () => {
            overlay.innerHTML = `
                <div style="color:#fff; text-align:center; padding:40px 20px; max-width:400px;">
                    <div style="font-size:3rem; margin-bottom:16px;">🔒</div>
                    <h3 style="margin-bottom:12px;">Acesso não autorizado</h3>
                    <p style="opacity:0.8; line-height:1.6;">
                        Sem o consentimento para o uso dos dados de saúde, não é possível utilizar o Ascenda.<br><br>
                        Se mudar de ideia, acesse o app novamente.
                    </p>
                </div>`;
        });
    }

    // ── Controle de exibição ──────────────────────────────────────────────────
    // Se já aceitou → garante que o modal está oculto e sai
    if (localStorage.getItem('monjaro_lgpd_consent')) {
        overlay.style.display = 'none';
        return;
    }

    // Novos usuários (sem onboarding completo) verão o consentimento durante o onboarding
    try {
        const profile = window.StorageService
            ? StorageService.getSafe(StorageService.KEYS.PROFILE, null)
            : JSON.parse(localStorage.getItem('ascenda_profile') || 'null');
        if (!profile || !profile.onboardingComplete) {
            overlay.style.display = 'none';
            return;
        }
    } catch (e) { /* fallback: mostra modal se algo der errado */ }

    // Usuário existente que completou onboarding mas ainda não consentiu
    overlay.style.display = 'flex';
}


// ── Tutorial Guiado (primeira vez) ───────────────────────────────────────
window._Tutorial = {
    _steps: [
        { target: '#card-weight-dashboard', title: 'Seu Peso', text: 'Aqui você vê seu peso atual e a variação. Toque para ver o histórico completo e registrar novos pesos.' },
        { target: '.card-injection-v10', title: 'Próxima Injeção', text: 'Acompanhe quando é sua próxima aplicação, o medicamento e a dosagem atual.' },
        { target: '.card-row-nutrition', title: 'Nutrição Diária', text: 'Seus rings de proteína, água e fibra. Acompanhe suas metas diárias de um relance.' },
        { target: '.card-bmi-premium', title: 'Seu IMC', text: 'Índice de Massa Corporal atualizado automaticamente. A barra mostra sua faixa.' },
        { target: '#btn-open-more-modal', title: 'Mais Opções', text: 'Toque no + para acessar Perfil, Relatórios, Jornada, Sintomas, Ajuda e Boas Práticas.', position: 'above' }
    ],
    _current: 0,

    start() {
        if (localStorage.getItem('ascenda_tutorial_done')) return;
        this._current = 0;
        this._show();
    },

    _show() {
        const step = this._steps[this._current];
        if (!step) return this._finish();

        const el = document.querySelector(step.target);
        if (!el) return this._next();

        const spotlight = document.getElementById('tutorial-spotlight');
        const tooltip = document.getElementById('tutorial-tooltip');
        const titleEl = document.getElementById('tutorial-title');
        const textEl = document.getElementById('tutorial-text');
        const stepsEl = document.getElementById('tutorial-steps');
        const nextBtn = document.getElementById('tutorial-next-btn');
        if (!spotlight || !tooltip) return;

        // Scroll element into view first, then position after scroll settles
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });

        setTimeout(() => {
            const rect = el.getBoundingClientRect();
            const pad = 10;

            // Spotlight uses position:fixed — so use viewport coords directly
            spotlight.style.position = 'fixed';
            spotlight.style.display = 'block';
            spotlight.style.top = (rect.top - pad) + 'px';
            spotlight.style.left = (rect.left - pad) + 'px';
            spotlight.style.width = (rect.width + pad * 2) + 'px';
            spotlight.style.height = (rect.height + pad * 2) + 'px';
            spotlight.classList.add('active');

            // Tooltip also fixed
            tooltip.style.position = 'fixed';
            tooltip.style.display = 'block';

            // Horizontal: center on element, clamped to screen
            const tooltipWidth = 300;
            let left = rect.left + (rect.width / 2) - (tooltipWidth / 2);
            left = Math.max(12, Math.min(left, window.innerWidth - tooltipWidth - 12));
            tooltip.style.left = left + 'px';
            tooltip.style.width = tooltipWidth + 'px';

            // Vertical: prefer below element, but if nav bar is close or not enough space, go above
            const navBarHeight = 70; // bottom nav bar
            const spaceBelow = window.innerHeight - rect.bottom - navBarHeight;
            const spaceAbove = rect.top - 80; // 80 = header height

            if (step.position === 'above' || spaceBelow < 160) {
                // Place above the element
                tooltip.style.top = 'auto';
                tooltip.style.bottom = (window.innerHeight - rect.top + pad + 8) + 'px';
            } else {
                // Place below the element
                tooltip.style.bottom = 'auto';
                tooltip.style.top = (rect.bottom + pad + 8) + 'px';
            }

            titleEl.textContent = step.title;
            textEl.textContent = step.text;
            stepsEl.textContent = `${this._current + 1} de ${this._steps.length}`;
            nextBtn.textContent = this._current === this._steps.length - 1 ? 'Concluir' : 'Próximo';
        }, 500);

        nextBtn.onclick = () => this._next();
        spotlight.onclick = () => this._next();
    },

    _next() {
        this._current++;
        const tooltip = document.getElementById('tutorial-tooltip');
        if (tooltip) { tooltip.style.top = 'auto'; tooltip.style.bottom = 'auto'; }
        if (this._current >= this._steps.length) return this._finish();
        this._show();
    },

    _finish() {
        localStorage.setItem('ascenda_tutorial_done', 'true');
        const spotlight = document.getElementById('tutorial-spotlight');
        const tooltip = document.getElementById('tutorial-tooltip');
        if (spotlight) { spotlight.style.display = 'none'; spotlight.classList.remove('active'); }
        if (tooltip) tooltip.style.display = 'none';
    }
};

window.addEventListener("DOMContentLoaded", async () => {

    // 0. (Movido para depois do loadFromCloud para evitar race conditions)


    // Botão "Política de Privacidade" nas configurações
    const btnOpenLgpd = document.getElementById('btn-open-lgpd-info');
    if (btnOpenLgpd) {
        btnOpenLgpd.addEventListener('click', () => {
            const overlay = document.getElementById('modal-lgpd');
            if (!overlay) return;

            const alreadyConsented = !!localStorage.getItem('monjaro_lgpd_consent');
            const footer = overlay.querySelector('.modal-footer');
            const chkLabel = overlay.querySelector('label[style*="display:flex"]');

            if (alreadyConsented) {
                // Modo leitura: oculta rodapé e checkbox, mostra só botão "Fechar"
                if (footer) footer.style.display = 'none';
                if (chkLabel) chkLabel.style.display = 'none';

                // Adiciona botão "Fechar" no header se ainda não existir
                const modalHeader = overlay.querySelector('.modal-header');
                if (modalHeader && !modalHeader.querySelector('#btn-lgpd-close')) {
                    const closeBtn = document.createElement('button');
                    closeBtn.id = 'btn-lgpd-close';
                    closeBtn.className = 'btn btn-secondary';
                    closeBtn.textContent = 'Fechar';
                    closeBtn.style.cssText = 'margin-left:auto; padding:6px 16px; font-size:0.85rem;';
                    closeBtn.addEventListener('click', () => { overlay.style.display = 'none'; });
                    modalHeader.style.display = 'flex';
                    modalHeader.style.alignItems = 'center';
                    modalHeader.appendChild(closeBtn);
                }
            } else {
                // Modo consentimento: garante que tudo está visível
                if (footer) footer.style.display = '';
                if (chkLabel) chkLabel.style.display = '';
                // Garante que handlers já foram vinculados
                _checkLgpdConsent();
            }

            overlay.style.display = 'flex';
        });
    }

    // 1. Inicializa o Supabase Client
    if (window.SupabaseService) SupabaseService.init();

    if (window.AuthService) {

        // 2. Bind da UI de autenticação PRIMEIRO — handlers disponíveis imediatamente,
        // mesmo que a verificação de sessão do Supabase demore (rede lenta).
        AuthService.bindAuthUI();

        // 3. Verifica sessão e registra onAuthStateChange
        const hasSession = await AuthService.init();

        if (hasSession) {
            // 4. Mostra o app imediatamente com dados locais (rápido)
            AuthService.gate();
            App.init();

            // Remove o snapshot recursivo que crescia a cada save (bug: incluía a si mesmo)
            try { localStorage.removeItem('monjaro_last_good_state'); } catch (e) {}

            // 5. Migração local → nuvem (só roda uma vez, se ainda não migrou)
            if (window.MigrationService) {
                await MigrationService.migrateLocalDataToSupabase();
            }

            // 6. Sincroniza com a nuvem em background e atualiza a view
            StorageService.loadFromCloud().then(() => {
                // Completa envios de fotos que falharam antes (sem bloquear a tela)
                if (window.JourneyService) JourneyService.syncPhotosToCloud();

                if (window.App && window.Router) {
                    App.refreshTab(Router.currentTab || 'hoje');
                }

                // Restaura consentimento LGPD do perfil cloud se ausente localmente
                if (!localStorage.getItem('monjaro_lgpd_consent')) {
                    const profile = StorageService.getSafe(StorageService.KEYS.PROFILE, {});
                    if (profile.lgpd_consent) {
                        localStorage.setItem('monjaro_lgpd_consent', 'true');
                        const lgpdOverlay = document.getElementById('modal-lgpd');
                        if (lgpdOverlay) lgpdOverlay.style.display = 'none';
                    }
                }

                // Verifica gate após carregar dados atualizados do perfil
                if (window.AuthService) AuthService.gate();

                // 6a. Verifica consentimento LGPD APÓS carregar os dados da nuvem (evitar piscar modal à toa)
                _checkLgpdConsent();

                // 6b. Verifica primeiro acesso APÓS a nuvem confirmar onboardingComplete
                if (window.ProfileService && ProfileService.isFirstRun()) {
                    if (typeof App.showOnboardingModal === 'function') {
                        App.showOnboardingModal();
                    }
                }

            }).catch(e => { console.warn('loadFromCloud falhou:', e); _checkLgpdConsent(); });

            // 6c. Tutorial guiado (só na primeira vez, depois dos dados carregarem)
            setTimeout(() => { if (window._Tutorial) _Tutorial.start(); }, 1200);

            // 7. Agenda notificações do dia
            if (window.NotificationService) NotificationService.scheduleAll();

        } else {
            // Sem sessão: mostra tela de login
            AuthService.gate();
        }

        // 8. Libera o _onSignIn para atuar em logins futuros
        AuthService._bootDone = true;

    } else {
        // Fallback: sem Supabase, inicia normalmente (modo offline)
        App.init();
        if (window.NotificationService) NotificationService.scheduleAll();
    }
});

/* ── Barra de abas: "lente" de vidro que desliza até a aba ativa ── */
(function () {
    'use strict';
    function setup() {
        var inner = document.querySelector('.bottom-nav-inner');
        if (!inner || inner.querySelector('.nav-lens')) return;
        var lens = document.createElement('span');
        lens.className = 'nav-lens';
        lens.setAttribute('aria-hidden', 'true');
        inner.insertBefore(lens, inner.firstChild);

        var first = true;
        function place() {
            var active = inner.querySelector('.nav-item.active:not(.nav-fab)');
            if (!active || !active.offsetWidth) { if (lens.classList.contains('on')) lens.classList.remove('on'); return; }
            if (first) { lens.style.transition = 'none'; }
            lens.style.width = (active.offsetWidth - 2) + 'px';
            lens.style.transform = 'translateX(' + (active.offsetLeft + 1) + 'px)';
            if (!lens.classList.contains('on')) lens.classList.add('on');
            if (first) {
                void lens.offsetWidth;
                lens.style.transition = '';
                first = false;
            }
        }
        place();
        new MutationObserver(function (muts) {
            for (var i = 0; i < muts.length; i++) { if (muts[i].target !== lens) { place(); return; } }
        }).observe(inner, { attributes: true, attributeFilter: ['class'], subtree: true });
        if (window.ResizeObserver) new ResizeObserver(function () { first = true; place(); }).observe(inner);
        window.addEventListener('resize', function () { first = true; place(); });

        // efeito de toque: a lente cresce um pouco enquanto o dedo está na aba
        inner.addEventListener('pointerdown', function (e) {
            var it = e.target.closest('.nav-item');
            if (it && !it.classList.contains('nav-fab')) lens.classList.add('press');
        });
        ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (ev) {
            inner.addEventListener(ev, function () { lens.classList.remove('press'); });
        });
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setup);
    else setup();
})();
