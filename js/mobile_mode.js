// js/mobile_mode.js
(function () {
    const STATIONS = ['門診藥局', '住院藥局', '急診藥局', '調配藥局'];
    const STORAGE_MODE_KEY = 'femh_ui_mode_v1';

    let activeMobileTab = 'transfer'; // 'transfer' | 'balances'
    let activeBalanceStation = '門診藥局';
    let balanceCacheByStation = {};
    let todayNetByStation = {};
    let lastBalanceUpdatedAt = '';
    let isLoadingBalances = false;

    let isCameraScanning = false;
    let cameraStream = null;
    let scanRafId = null;
    let html5QrScanner = null;
    let scanTargetInputId = 'barcodeInput';

    function escapeHtml(val) {
        if (typeof API !== 'undefined' && typeof API.escapeHtml === 'function') {
            return API.escapeHtml(val);
        }
        return String(val ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function nowTaipeiStr() {
        if (typeof window.nowTaipeiStr === 'function') return window.nowTaipeiStr();
        return new Date(Date.now() + 8 * 3600 * 1000)
            .toISOString()
            .replace('T', ' ')
            .substring(0, 19);
    }

    function toTaipeiTimeStr(raw) {
        if (!raw) return '';
        if (typeof window.toTaipeiTimeStr === 'function') return window.toTaipeiTimeStr(raw);
        const s = String(raw).trim();
        if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(s)) {
            const d = new Date(s);
            if (!isNaN(d.getTime())) {
                return new Date(d.getTime() + 8 * 3600 * 1000)
                    .toISOString()
                    .replace('T', ' ')
                    .substring(0, 19);
            }
        }
        return s.replace('T', ' ').substring(0, 19);
    }

    function calcSignedDeltaForStation(tx, station) {
        const cat = String(tx?.record_category || '').trim();
        const rawQty = Number(tx?.quantity || 0);
        const absQty = Math.abs(rawQty);

        if (cat === '調撥') {
            const outDept = String(tx?.out_dept || '').trim();
            const inDept = String(tx?.in_dept || '').trim();
            if (inDept === station && outDept !== station) return absQty;
            if (outDept === station && inDept !== station) return -absQty;
            return 0;
        }
        if (cat === '調劑') {
            return String(tx?.station || '').trim() === station ? rawQty : 0;
        }
        return 0;
    }

    function ensureMobileShell() {
        let shell = document.getElementById('mobileModeShell');
        if (!shell) {
            shell = document.createElement('div');
            shell.id = 'mobileModeShell';
            shell.className = 'd-none bg-light min-vh-100';
            document.body.appendChild(shell);
        }

        if (!shell.dataset.built) {
            shell.dataset.built = '1';
            shell.innerHTML = `
                <div class="bg-danger text-white sticky-top shadow-sm" style="z-index:1030;">
                    <div class="d-flex justify-content-between align-items-center px-3 py-2">
                        <div>
                            <div class="fw-bold small">📱 藥品調撥與即時結存（手機版）</div>
                            <div class="opacity-75" style="font-size:0.75rem;" id="mobileUserBadge">未登入</div>
                        </div>
                        <div class="d-flex gap-1">
                            <button type="button" class="btn btn-sm btn-light fw-bold py-1 px-2" id="mobileSwitchDesktopBtn">💻 電腦版</button>
                            <button type="button" class="btn btn-sm btn-outline-light py-1 px-2" id="mobileLogoutBtn">登出</button>
                        </div>
                    </div>
                    <div class="d-flex bg-white border-bottom">
                        <button type="button" class="btn flex-fill rounded-0 py-2 fw-bold border-0 border-bottom border-3 border-danger text-danger" id="mobileTabTransferBtn">
                            🔄 調撥作業
                        </button>
                        <button type="button" class="btn flex-fill rounded-0 py-2 fw-bold border-0 text-secondary" id="mobileTabBalancesBtn">
                            📊 即時結存量
                        </button>
                    </div>
                </div>

                <div class="container-fluid px-2 py-3" style="max-width:920px;">
                    <div id="mobileTransferPane"></div>
                    <div id="mobileBalancesPane" class="d-none"></div>
                </div>

                <!-- 2D 相機掃碼 Modal -->
                <div class="modal fade" id="mobileCameraScanModal" tabindex="-1" aria-hidden="true">
                    <div class="modal-dialog modal-dialog-centered modal-fullscreen-sm-down">
                        <div class="modal-content">
                            <div class="modal-header bg-dark text-white py-2">
                                <h6 class="modal-title fw-bold mb-0">📷 掃描 2D 藥品條碼</h6>
                                <button type="button" class="btn-close btn-close-white" id="closeMobileCameraBtn" aria-label="Close"></button>
                            </div>
                            <div class="modal-body p-2 bg-black d-flex flex-column align-items-center justify-content-center" style="min-height:300px;">
                                <video id="mobileScanVideo" class="w-100 rounded" playsinline autoplay muted style="max-height:60vh;object-fit:cover;"></video>
                                <div id="mobileHtml5QrRegion" class="w-100 d-none"></div>
                                <div class="text-white-50 small mt-2 text-center" id="mobileScanStatusText">請將 2D 條碼置於鏡頭畫面中央</div>
                            </div>
                            <div class="modal-footer py-2">
                                <button type="button" class="btn btn-secondary btn-sm w-100" id="cancelMobileCameraBtn">關閉相機</button>
                            </div>
                        </div>
                    </div>
                </div>
            `;
            bindMobileShellEvents();
        }

        const badge = document.getElementById('mobileUserBadge');
        if (badge && window.currentUser) {
            badge.textContent = `${window.currentUser.name || ''} (${window.currentUser.empId || ''})｜${window.currentUser.station || ''}`;
        }

        return shell;
    }

    function setDesktopShellHidden(hidden) {
        const mainSection = document.getElementById('mainSection');
        if (mainSection) {
            if (hidden) {
                mainSection.classList.add('d-none');
            } else {
                mainSection.classList.remove('d-none');
                mainSection.classList.remove('hidden');
            }
        }

        const headerEl = document.querySelector('.academic-header');
        if (headerEl) {
            headerEl.classList.toggle('d-none', hidden);
        }

        const extraCandidates = [
            document.getElementById('mainAppContainer'),
            document.getElementById('appContainer'),
            document.getElementById('mainWrapper'),
            document.querySelector('.main-content'),
            document.querySelector('nav.navbar')
        ];
        extraCandidates.forEach(el => {
            if (el) el.classList.toggle('d-none', hidden);
        });
    }

    function mountTransferPaneIntoMobile() {
        const pane = document.getElementById('mobileTransferPane');
        const desktopTransferContent = document.getElementById('content-transfer');
        if (!pane || !desktopTransferContent) return;

        if (!pane.contains(desktopTransferContent)) {
            desktopTransferContent.classList.remove('d-none');
            desktopTransferContent.classList.remove('hidden');
            desktopTransferContent.style.display = 'block';
            pane.appendChild(desktopTransferContent);
        }

        attachCameraButtonToTransferBarcode();
        window.initTransferSection?.();
        window.loadRecentTwoDaysTransfers?.();
    }

    function restoreTransferPaneToDesktop() {
        const pane = document.getElementById('mobileTransferPane');
        const desktopTransferContent = document.getElementById('content-transfer');
        if (!pane || !desktopTransferContent) return;

        if (pane.contains(desktopTransferContent)) {
            const parentContainer =
                document.querySelector('.content-area') ||
                document.getElementById('tabContentContainer') ||
                document.querySelector('.tab-content') ||
                document.body;
            parentContainer.appendChild(desktopTransferContent);
            desktopTransferContent.style.display = '';
        }
    }

    function attachCameraButtonToTransferBarcode() {
        const barcodeInput = document.getElementById('barcodeInput');
        if (!barcodeInput || barcodeInput.dataset.hasMobileCamBtn === '1') return;

        barcodeInput.dataset.hasMobileCamBtn = '1';
        const parent = barcodeInput.parentElement;
        if (!parent) return;

        const wrap = document.createElement('div');
        wrap.className = 'input-group';
        parent.insertBefore(wrap, barcodeInput);
        wrap.appendChild(barcodeInput);

        const camBtn = document.createElement('button');
        camBtn.type = 'button';
        camBtn.className = 'btn btn-outline-danger fw-bold';
        camBtn.id = 'mobileStartScanBarcodeBtn';
        camBtn.textContent = '📷 掃 2D 條碼';
        camBtn.addEventListener('click', () => openMobileBarcodeScanner('barcodeInput'));
        wrap.appendChild(camBtn);
    }

    async function ensureHtml5QrcodeLoaded() {
        if (typeof window.Html5Qrcode === 'function') return true;
        return new Promise((resolve) => {
            const existing = document.querySelector('script[data-html5-qrcode="1"]');
            if (existing) {
                existing.addEventListener('load', () => resolve(typeof window.Html5Qrcode === 'function'));
                existing.addEventListener('error', () => resolve(false));
                return;
            }
            const s = document.createElement('script');
            s.src = 'https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js';
            s.dataset.html5Qrcode = '1';
            s.onload = () => resolve(typeof window.Html5Qrcode === 'function');
            s.onerror = () => resolve(false);
            document.head.appendChild(s);
        });
    }

    function applyScannedBarcodeValue(rawCode) {
        const cleaned = String(rawCode || '').trim();
        if (!cleaned) return;
        const inp = document.getElementById(scanTargetInputId) || document.getElementById('barcodeInput');
        if (!inp) return;

        inp.value = cleaned;
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        inp.dispatchEvent(new Event('change', { bubbles: true }));
        inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
    }

    async function stopMobileBarcodeScanner() {
        isCameraScanning = false;
        if (scanRafId) {
            cancelAnimationFrame(scanRafId);
            scanRafId = null;
        }
        if (cameraStream) {
            cameraStream.getTracks().forEach(t => t.stop());
            cameraStream = null;
        }
        const videoEl = document.getElementById('mobileScanVideo');
        if (videoEl) {
            videoEl.srcObject = null;
            videoEl.classList.add('d-none');
        }
        if (html5QrScanner) {
            try {
                await html5QrScanner.stop();
                await html5QrScanner.clear();
            } catch (_) {}
            html5QrScanner = null;
        }
        const qrRegion = document.getElementById('mobileHtml5QrRegion');
        if (qrRegion) {
            qrRegion.innerHTML = '';
            qrRegion.classList.add('d-none');
        }
    }

    async function openMobileBarcodeScanner(targetInputId = 'barcodeInput') {
        scanTargetInputId = targetInputId;
        const modalEl = document.getElementById('mobileCameraScanModal');
        const statusEl = document.getElementById('mobileScanStatusText');
        const videoEl = document.getElementById('mobileScanVideo');
        const qrRegion = document.getElementById('mobileHtml5QrRegion');
        if (!modalEl) return;

        const bsModal = bootstrap.Modal.getOrCreateInstance(modalEl);
        bsModal.show();
        if (statusEl) statusEl.textContent = '正在啟動後置相機（2D 條碼優先）...';

        await stopMobileBarcodeScanner();
        isCameraScanning = true;

        const hasNative2DDetector = typeof window.BarcodeDetector === 'function';
        if (hasNative2DDetector && navigator.mediaDevices?.getUserMedia && videoEl) {
            try {
                let detector = null;
                try {
                    detector = new window.BarcodeDetector({
                        formats: ['qr_code', 'data_matrix', 'aztec', 'pdf417']
                    });
                } catch (_) {
                    detector = new window.BarcodeDetector();
                }

                cameraStream = await navigator.mediaDevices.getUserMedia({
                    video: {
                        facingMode: { ideal: 'environment' },
                        width: { ideal: 1280 },
                        height: { ideal: 720 }
                    },
                    audio: false
                });

                videoEl.classList.remove('d-none');
                videoEl.srcObject = cameraStream;
                await videoEl.play();
                if (statusEl) statusEl.textContent = '請對準 2D 條碼進行掃描...';

                const tick = async () => {
                    if (!isCameraScanning || !videoEl || videoEl.readyState < 2) {
                        if (isCameraScanning) scanRafId = requestAnimationFrame(tick);
                        return;
                    }
                    try {
                        const codes = await detector.detect(videoEl);
                        if (Array.isArray(codes) && codes.length > 0 && codes[0].rawValue) {
                            const foundVal = String(codes[0].rawValue).trim();
                            bsModal.hide();
                            await stopMobileBarcodeScanner();
                            applyScannedBarcodeValue(foundVal);
                            return;
                        }
                    } catch (_) {}
                    if (isCameraScanning) scanRafId = requestAnimationFrame(tick);
                };
                scanRafId = requestAnimationFrame(tick);
                return;
            } catch (_) {
                if (cameraStream) {
                    cameraStream.getTracks().forEach(t => t.stop());
                    cameraStream = null;
                }
            }
        }

        const loaded = await ensureHtml5QrcodeLoaded();
        if (loaded && qrRegion) {
            try {
                qrRegion.classList.remove('d-none');
                html5QrScanner = new window.Html5Qrcode('mobileHtml5QrRegion');
                const formatsToSupport = window.Html5QrcodeSupportedFormats
                    ? [
                        window.Html5QrcodeSupportedFormats.QR_CODE,
                        window.Html5QrcodeSupportedFormats.DATA_MATRIX,
                        window.Html5QrcodeSupportedFormats.AZTEC,
                        window.Html5QrcodeSupportedFormats.PDF_417
                    ]
                    : undefined;

                await html5QrScanner.start(
                    { facingMode: 'environment' },
                    { fps: 10, qrbox: { width: 240, height: 240 }, formatsToSupport },
                    async (decodedText) => {
                        const cleanText = String(decodedText || '').trim();
                        if (!cleanText) return;
                        bsModal.hide();
                        await stopMobileBarcodeScanner();
                        applyScannedBarcodeValue(cleanText);
                    },
                    () => {}
                );
                if (statusEl) statusEl.textContent = '請對準 2D 條碼進行掃描...';
                return;
            } catch (_) {}
        }

        if (statusEl) {
            statusEl.textContent = '無法啟動相機或目前瀏覽器不支援相機 2D 掃碼，請確認已授權相機權限並使用 HTTPS。';
        }
    }

    function renderBalancesPaneHtml() {
        const pane = document.getElementById('mobileBalancesPane');
        if (!pane) return;

        pane.innerHTML = `
            <div class="d-flex justify-content-between align-items-center mb-2 px-1">
                <div class="small text-muted" id="mobileBalUpdatedAt">
                    ${lastBalanceUpdatedAt ? `最後更新：${escapeHtml(lastBalanceUpdatedAt)}` : '尚未載入結存'}
                </div>
                <button type="button" class="btn btn-sm btn-outline-danger fw-bold" id="mobileBalRefreshBtn">🔄 重整</button>
            </div>

            <div class="row g-2 mb-2">
                ${STATIONS.map(st => `
                    <div class="col-6 col-sm-3">
                        <button type="button"
                            class="btn w-100 fw-bold py-2 ${activeBalanceStation === st ? 'btn-danger text-white' : 'btn-outline-danger bg-white'}"
                            data-mobile-bal-station="${escapeHtml(st)}">
                            ${escapeHtml(st)}
                        </button>
                    </div>
                `).join('')}
            </div>

            <div class="card border-0 shadow-sm mb-2">
                <div class="card-body p-2">
                    <input type="search" id="mobileBalKeywordInput" class="form-control form-control-sm"
                        placeholder="搜尋藥品代碼、批價代碼或藥名..." autocomplete="off">
                </div>
            </div>

            <div class="d-flex justify-content-between align-items-center small text-muted mb-2 px-1">
                <span>目前單位：<strong class="text-dark">${escapeHtml(activeBalanceStation)}</strong></span>
                <span id="mobileBalCountLabel">共 0 項</span>
            </div>

            <div id="mobileBalCardsList"></div>
        `;

        pane.querySelectorAll('[data-mobile-bal-station]').forEach(btn => {
            btn.addEventListener('click', () => {
                activeBalanceStation = btn.getAttribute('data-mobile-bal-station') || '門診藥局';
                renderBalancesPaneHtml();
                renderBalanceCards();
            });
        });

        document.getElementById('mobileBalRefreshBtn')?.addEventListener('click', () => loadMobileRealtimeBalances(true));
        document.getElementById('mobileBalKeywordInput')?.addEventListener('input', () => renderBalanceCards());

        renderBalanceCards();
    }

    function renderBalanceCards() {
        const listEl = document.getElementById('mobileBalCardsList');
        const countEl = document.getElementById('mobileBalCountLabel');
        if (!listEl) return;

        if (isLoadingBalances && !Object.keys(balanceCacheByStation).length) {
            listEl.innerHTML = '<div class="text-center text-muted py-4 bg-white rounded border">正在讀取管制藥即時結存...</div>';
            return;
        }

        const kw = String(document.getElementById('mobileBalKeywordInput')?.value || '').trim().toUpperCase();
        const stationRows = balanceCacheByStation[activeBalanceStation] || [];
        const stationTodayNet = todayNetByStation[activeBalanceStation] || {};

        const filtered = stationRows.filter(item => {
            if (!kw) return true;
            return (
                String(item.inv_code || '').toUpperCase().includes(kw) ||
                String(item.price_code || '').toUpperCase().includes(kw) ||
                String(item.drug_name || '').toUpperCase().includes(kw)
            );
        });

        if (countEl) countEl.textContent = `顯示 ${filtered.length} / ${stationRows.length} 項`;

        if (!filtered.length) {
            listEl.innerHTML = '<div class="text-center text-muted py-4 bg-white rounded border">查無符合的管制藥品項</div>';
            return;
        }

        listEl.innerHTML = filtered.map(item => {
            const invUpper = String(item.inv_code || '').trim().toUpperCase();
            const bal = Number(item.balance ?? 0);
            const net = Number(stationTodayNet[invUpper] ?? 0);
            const balCls = bal < 0 ? 'text-danger' : (bal > 0 ? 'text-primary' : 'text-secondary');
            const netText = net > 0 ? `+${net}` : String(net);
            const netCls = net < 0 ? 'text-danger' : (net > 0 ? 'text-success' : 'text-muted');

            return `
                <div class="bg-white border rounded-3 p-3 mb-2 shadow-sm">
                    <div class="d-flex justify-content-between align-items-start gap-2">
                        <div>
                            <div class="fw-bold text-dark">${escapeHtml(item.drug_name || '')}</div>
                            <div class="small text-muted mt-1">
                                代碼：<strong class="font-monospace text-dark">${escapeHtml(item.inv_code || '')}</strong>
                                ${item.price_code ? `｜批價：<span class="font-monospace">${escapeHtml(item.price_code)}</span>` : ''}
                            </div>
                        </div>
                        <div class="text-end" style="min-width:84px;">
                            <div class="small text-muted">即時結存</div>
                            <div class="fs-4 fw-bold ${balCls}">${escapeHtml(String(bal))}</div>
                            <div class="small fw-bold ${netCls}">今日 ${escapeHtml(netText)}</div>
                        </div>
                    </div>
                </div>
            `;
        }).join('');
    }

    async function loadMobileRealtimeBalances(force = false) {
        if (isLoadingBalances) return;
        if (!force && Object.keys(balanceCacheByStation).length > 0) {
            renderBalanceCards();
            return;
        }

        isLoadingBalances = true;
        renderBalanceCards();

        try {
            const todayStr = nowTaipeiStr().substring(0, 10);
            const [balResponses, txRows] = await Promise.all([
                Promise.all(
                    STATIONS.map(st =>
                        API.get('getCtrlRealtimeBalances', { station: st })
                            .then(res => ({ st, res }))
                            .catch(() => ({ st, res: null }))
                    )
                ),
                API.get('getTransactions', {
                    startDate: todayStr,
                    endDate: todayStr,
                    category: '全部',
                    isCtrl: '1'
                }).catch(() => [])
            ]);

            const drugMasterSource = Array.isArray(window.ctrlDrugDB) && window.ctrlDrugDB.length
                ? window.ctrlDrugDB
                : (Array.isArray(window.allCtrlDrugsDB) ? window.allCtrlDrugsDB : []);

            const baseDrugs = drugMasterSource.map(d => ({
                inv_code: String(d.inv_code || '').trim(),
                price_code: String(d.price_code || '').trim(),
                drug_name: String(d.drug_name || '').trim()
            }));

            const nextCache = {};
            const nextTodayNet = {};

            for (const st of STATIONS) {
                const hit = balResponses.find(x => x.st === st);
                const balMap = (hit?.res?.balances && typeof hit.res.balances === 'object')
                    ? hit.res.balances
                    : {};

                const mergedCodes = new Set(baseDrugs.map(d => d.inv_code.toUpperCase()).filter(Boolean));
                Object.keys(balMap).forEach(k => {
                    const uk = String(k || '').trim().toUpperCase();
                    if (uk) mergedCodes.add(uk);
                });

                const rows = Array.from(mergedCodes).map(uk => {
                    const master = baseDrugs.find(d => d.inv_code.toUpperCase() === uk);
                    const matchedKey = Object.keys(balMap).find(k => String(k).trim().toUpperCase() === uk);
                    const val = matchedKey !== undefined ? Number(balMap[matchedKey] ?? 0) : 0;
                    return {
                        inv_code: master?.inv_code || uk,
                        price_code: master?.price_code || '',
                        drug_name: master?.drug_name || uk,
                        balance: isNaN(val) ? 0 : val
                    };
                });

                nextCache[st] = rows;

                const netMap = {};
                (Array.isArray(txRows) ? txRows : []).forEach(tx => {
                    if (!tx || tx.record_status === '已作廢') return;
                    const ts = toTaipeiTimeStr(tx.created_at);
                    if (!ts.startsWith(todayStr)) return;
                    const invUpper = String(tx.inv_code || '').trim().toUpperCase();
                    if (!invUpper) return;
                    const delta = calcSignedDeltaForStation(tx, st);
                    if (delta !== 0) {
                        netMap[invUpper] = (netMap[invUpper] || 0) + delta;
                    }
                });
                nextTodayNet[st] = netMap;
            }

            balanceCacheByStation = nextCache;
            todayNetByStation = nextTodayNet;
            lastBalanceUpdatedAt = nowTaipeiStr();

            const updEl = document.getElementById('mobileBalUpdatedAt');
            if (updEl) updEl.textContent = `最後更新：${lastBalanceUpdatedAt}`;
        } catch (err) {
            const listEl = document.getElementById('mobileBalCardsList');
            if (listEl) {
                listEl.innerHTML = `<div class="alert alert-danger small">讀取即時結存失敗：${escapeHtml(err.message || '網路異常')}</div>`;
            }
        } finally {
            isLoadingBalances = false;
            renderBalanceCards();
        }
    }

    function switchMobileTab(tabName) {
        activeMobileTab = tabName === 'balances' ? 'balances' : 'transfer';
        const tBtn = document.getElementById('mobileTabTransferBtn');
        const bBtn = document.getElementById('mobileTabBalancesBtn');
        const tPane = document.getElementById('mobileTransferPane');
        const bPane = document.getElementById('mobileBalancesPane');

        const isBal = activeMobileTab === 'balances';
        if (tBtn) {
            tBtn.className = `btn flex-fill rounded-0 py-2 fw-bold border-0 ${!isBal ? 'border-bottom border-3 border-danger text-danger' : 'text-secondary'}`;
        }
        if (bBtn) {
            bBtn.className = `btn flex-fill rounded-0 py-2 fw-bold border-0 ${isBal ? 'border-bottom border-3 border-danger text-danger' : 'text-secondary'}`;
        }
        if (tPane) tPane.classList.toggle('d-none', isBal);
        if (bPane) bPane.classList.toggle('d-none', !isBal);

        if (isBal) {
            renderBalancesPaneHtml();
            loadMobileRealtimeBalances(false);
        } else {
            mountTransferPaneIntoMobile();
        }
    }

    function bindMobileShellEvents() {
        document.getElementById('mobileTabTransferBtn')?.addEventListener('click', () => switchMobileTab('transfer'));
        document.getElementById('mobileTabBalancesBtn')?.addEventListener('click', () => switchMobileTab('balances'));

        document.getElementById('mobileSwitchDesktopBtn')?.addEventListener('click', () => {
            window.enterDesktopMode?.();
        });

        document.getElementById('mobileLogoutBtn')?.addEventListener('click', async () => {
            await stopMobileBarcodeScanner();
            localStorage.removeItem(STORAGE_MODE_KEY);
            if (typeof window.handleLogout === 'function') {
                window.handleLogout();
            } else {
                location.reload();
            }
        });

        const modalEl = document.getElementById('mobileCameraScanModal');
        modalEl?.addEventListener('hidden.bs.modal', () => {
            stopMobileBarcodeScanner();
        });
        document.getElementById('closeMobileCameraBtn')?.addEventListener('click', () => {
            bootstrap.Modal.getOrCreateInstance(modalEl)?.hide();
        });
        document.getElementById('cancelMobileCameraBtn')?.addEventListener('click', () => {
            bootstrap.Modal.getOrCreateInstance(modalEl)?.hide();
        });
    }

    window.enterMobileMode = async function () {
        if (!window.currentUser) return;
        try { localStorage.setItem(STORAGE_MODE_KEY, 'mobile'); } catch (_) {}

        const st = String(window.currentUser.station || '').trim();
        if (STATIONS.includes(st)) {
            activeBalanceStation = st;
        }

        ensureMobileShell();
        setDesktopShellHidden(true);
        document.getElementById('mobileModeShell')?.classList.remove('d-none');

        switchMobileTab(activeMobileTab);
    };

    window.enterDesktopMode = async function () {
        try { localStorage.setItem(STORAGE_MODE_KEY, 'desktop'); } catch (_) {}
        await stopMobileBarcodeScanner();
        restoreTransferPaneToDesktop();
        document.getElementById('mobileModeShell')?.classList.add('d-none');
        setDesktopShellHidden(false);
        window.switchTab?.('transfer');
    };

    function bindLoginModeButtons() {
        const mobileBtn = document.getElementById('loginMobileBtn');
        if (mobileBtn && mobileBtn.dataset.bound !== '1') {
            mobileBtn.dataset.bound = '1';
            mobileBtn.addEventListener('click', () => {
                window.__pendingLoginMode = 'mobile';
                const loginForm = document.getElementById('loginForm') || mobileBtn.closest('form');
                if (loginForm) {
                    if (typeof loginForm.requestSubmit === 'function') {
                        loginForm.requestSubmit();
                    } else {
                        loginForm.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
                    }
                } else {
                    (document.getElementById('loginDesktopBtn') || document.getElementById('loginBtn'))?.click();
                }
            });
        }

        const desktopBtnIds = ['loginDesktopBtn', 'loginBtn'];
        desktopBtnIds.forEach(id => {
            const btn = document.getElementById(id);
            if (btn && btn.dataset.bound !== '1') {
                btn.dataset.bound = '1';
                btn.addEventListener('click', () => {
                    window.__pendingLoginMode = 'desktop';
                });
            }
        });
    }

    window.onUserAuthenticatedForMode = function () {
        const chosenMode = window.__pendingLoginMode || localStorage.getItem(STORAGE_MODE_KEY) || 'desktop';
        window.__pendingLoginMode = null;
        if (chosenMode === 'mobile') {
            window.enterMobileMode();
        } else {
            window.enterDesktopMode();
        }
    };

    document.addEventListener('DOMContentLoaded', () => {
        bindLoginModeButtons();
        ensureMobileShell();
    });
})();
