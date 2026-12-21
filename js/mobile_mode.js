// js/mobile_mode.js
(function () {
    const STATIONS = ['門診藥局', '住院藥局', '急診藥局', '調配藥局'];
    const STORAGE_MODE_KEY = 'femh_ui_mode_v1';
    const MOBILE_LOGO_SRC = 'img/femh-transfer-dispense-system-logo.jpeg';

    let activeMobileTab = 'transfer'; // 'transfer' | 'balances'
    let activeBalanceStation = '門診藥局';
    let balanceCacheByStation = {};
    let todayNetByStation = {};
    let lastBalanceUpdatedAt = '';
    let isLoadingBalances = false;

    let isCameraScanning = false;
    let isStoppingScanner = false;
    let cameraStream = null;
    let scanRafId = null;
    let html5QrScanner = null;
    let scanTargetInputId = 'barcodeInput';

    let recentTransferObserver = null;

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

    function escapeJsSingleQuote(val) {
        return String(val ?? '')
            .replace(/\\/g, '\\\\')
            .replace(/'/g, "\\'");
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

    function showBootstrapModalById(modalId) {
        const el = document.getElementById(modalId);
        if (!el) return;
        if (window.bootstrap?.Modal) {
            window.bootstrap.Modal.getOrCreateInstance(el).show();
            return;
        }
        el.classList.add('show');
        el.style.display = 'block';
        el.style.backgroundColor = 'rgba(0, 0, 0, 0.5)';
        el.removeAttribute('aria-hidden');
        el.setAttribute('aria-modal', 'true');
        document.body.classList.add('modal-open');
    }

    function hideBootstrapModalById(modalId) {
        const el = document.getElementById(modalId);
        if (!el) return;
        if (window.bootstrap?.Modal) {
            window.bootstrap.Modal.getOrCreateInstance(el).hide();
            return;
        }
        el.classList.remove('show');
        el.style.display = 'none';
        el.style.backgroundColor = '';
        el.setAttribute('aria-hidden', 'true');
        el.removeAttribute('aria-modal');
        document.body.classList.remove('modal-open');
    }

    function isMobileModeActive() {
        const shell = document.getElementById('mobileModeShell');
        return Boolean(shell && !shell.classList.contains('d-none'));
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
                    <div class="d-flex justify-content-between align-items-center px-3 py-2 gap-2">
                        <div class="d-flex align-items-center gap-2 min-w-0">
                            <img src="${MOBILE_LOGO_SRC}" alt="亞東紀念醫院 藥學部 Logo" class="header-brand-logo flex-shrink-0" onerror="this.style.display='none'">
                            <div class="min-w-0">
                                <div class="fw-bold small text-truncate">藥品調撥與即時結存</div>
                                <div class="opacity-75 text-truncate" style="font-size:0.75rem;" id="mobileUserBadge">未登入</div>
                            </div>
                        </div>
                        <div class="d-flex align-items-center gap-2 flex-shrink-0">
                            <span class="badge bg-light text-danger fw-bold">手機版</span>
                            <button type="button" class="btn btn-sm btn-outline-light py-1 px-2" id="mobileLogoutBtn">登出</button>
                        </div>
                    </div>
                    <div class="d-flex bg-white border-bottom">
                        <button type="button" class="btn flex-fill rounded-0 py-2 fw-bold border-0 border-bottom border-3 border-danger text-danger" id="mobileTabTransferBtn">
                            🔄 調撥作業
                        </button>
                        <button type="button" class="btn flex-fill rounded-0 py-2 fw-bold border-0 text-secondary" id="mobileTabBalancesBtn">
                            📊 管藥即時結存量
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

                <!-- 手機版共用詳細瀏覽 Modal（調撥單明細 / 即時結存調劑調撥紀錄唯讀瀏覽） -->
                <div class="modal fade" id="mobileDetailModal" tabindex="-1" aria-hidden="true">
                    <div class="modal-dialog modal-dialog-centered modal-dialog-scrollable">
                        <div class="modal-content">
                            <div class="modal-header bg-dark text-white py-2">
                                <h6 class="modal-title fw-bold mb-0" id="mobileDetailModalTitle">詳細紀錄</h6>
                                <button type="button" class="btn-close btn-close-white" id="closeMobileDetailBtn" aria-label="Close"></button>
                            </div>
                            <div class="modal-body small" id="mobileDetailModalBody"></div>
                            <div class="modal-footer py-2">
                                <button type="button" class="btn btn-secondary btn-sm w-100" id="cancelMobileDetailBtn">關閉</button>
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

    function getTransferRecordList() {
        const candidates = [
            window.recentTransferList,
            window.transferList,
            window.todayTransferList,
            window.recentTwoDaysTransferRows
        ];
        for (const arr of candidates) {
            if (Array.isArray(arr) && arr.length) return arr;
        }
        return [];
    }

    window.openMobileTransferDetailModal = function (txId) {
        const modalEl = document.getElementById('mobileDetailModal');
        const titleEl = document.getElementById('mobileDetailModalTitle');
        const bodyEl = document.getElementById('mobileDetailModalBody');
        if (!modalEl || !titleEl || !bodyEl) return;

        const list = getTransferRecordList();
        const rec = list.find(r => String(r?.id ?? r?.tx_id ?? r?.record_id ?? '') === String(txId));

        titleEl.textContent = '📦 調撥紀錄詳細內容';
        if (!rec) {
            bodyEl.innerHTML = `<div class="text-muted">找不到此筆調撥紀錄（ID: ${escapeHtml(txId)}）。</div>`;
        } else {
            const timeText = escapeHtml(toTaipeiTimeStr(rec.created_at || rec.time || ''));
            const outDept = escapeHtml(rec.out_dept || '-');
            const inDept = escapeHtml(rec.in_dept || '-');
            const invCode = escapeHtml(rec.inv_code || '-');
            const drugName = escapeHtml(rec.drug_name || '');
            const orderNo = escapeHtml(rec.prescribe_no || rec.order_no || rec.return_no || '-');
            const patientNo = escapeHtml(rec.patient_no || rec.chart_no || '-');
            const qtyText = escapeHtml(String(rec.quantity ?? '-'));
            const balText = escapeHtml(String(rec.balance_after ?? rec.current_balance ?? rec.balance ?? '-'));
            const opName = escapeHtml(rec.operator_name || rec.operator_emp_id || '-');
            const statusText = escapeHtml(rec.record_status || rec.status || '正常');
            const remarkText = escapeHtml(rec.remark || '-');

            bodyEl.innerHTML = `
                <div class="list-group list-group-flush">
                    <div class="list-group-item px-0 py-2"><strong>時間：</strong><span class="font-monospace">${timeText}</span></div>
                    <div class="list-group-item px-0 py-2"><strong>流向：</strong>${outDept} ➔ ${inDept}</div>
                    <div class="list-group-item px-0 py-2"><strong>藥品：</strong><span class="font-monospace">${invCode}</span> ${drugName}</div>
                    <div class="list-group-item px-0 py-2"><strong>領藥號／退藥號：</strong><span class="font-monospace">${orderNo}</span></div>
                    <div class="list-group-item px-0 py-2"><strong>病歷號：</strong><span class="font-monospace">${patientNo}</span></div>
                    <div class="list-group-item px-0 py-2"><strong>數量：</strong><strong class="text-primary">${qtyText}</strong></div>
                    <div class="list-group-item px-0 py-2"><strong>結存量：</strong>${balText}</div>
                    <div class="list-group-item px-0 py-2"><strong>操作藥師：</strong>${opName}</div>
                    <div class="list-group-item px-0 py-2"><strong>狀態：</strong>${statusText}</div>
                    <div class="list-group-item px-0 py-2"><strong>備註：</strong>${remarkText}</div>
                </div>
            `;
        }

        showBootstrapModalById('mobileDetailModal');
    };

    function renderMobileTransferCardsFromTable() {
        if (!isMobileModeActive()) return;

        const tbody = document.getElementById('recentTwoDaysTransferBody');
        if (!tbody) return;

        const tableWrap = tbody.closest('.table-responsive');
        if (!tableWrap) return;

        let cardContainer = document.getElementById('mobileRecentTransferCards');
        if (!cardContainer) {
            cardContainer = document.createElement('div');
            cardContainer.id = 'mobileRecentTransferCards';
            tableWrap.insertAdjacentElement('afterend', cardContainer);
        }

        tableWrap.classList.add('d-none');
        cardContainer.classList.remove('d-none');

        const trList = Array.from(tbody.querySelectorAll('tr'));
        if (!trList.length) {
            cardContainer.innerHTML = '<div class="text-center text-muted py-4 bg-white rounded border small">尚無調撥紀錄</div>';
            return;
        }

        if (trList.length === 1 && trList[0].querySelector('td[colspan]')) {
            const msg = trList[0].querySelector('td[colspan]')?.textContent?.trim() || '尚無調撥紀錄';
            cardContainer.innerHTML = `<div class="text-center text-muted py-4 bg-white rounded border small">${escapeHtml(msg)}</div>`;
            return;
        }

        const rawRecords = getTransferRecordList();

        cardContainer.innerHTML = trList.map((tr, idx) => {
            const cells = Array.from(tr.querySelectorAll('td'));
            if (cells.length < 9) return '';

            const timeStr = cells[0]?.textContent?.trim() || '';
            const flowStr = cells[1]?.textContent?.trim() || '';
            const drugStr = cells[2]?.textContent?.trim() || '';
            const orderStr = cells[3]?.textContent?.trim() || '-';
            const patientStr = cells[4]?.textContent?.trim() || '-';
            const qtyStr = cells[5]?.textContent?.trim() || '';
            const balStr = cells[6]?.textContent?.trim() || '-';
            const opStr = cells[7]?.textContent?.trim() || '-';
            const statusStr = cells[8]?.textContent?.trim() || '';
            const actionCell = cells[9] || null;

            const isVoid = statusStr.includes('作廢') || tr.classList.contains('table-secondary') || tr.classList.contains('text-muted');

            let recordId = '';
            const actionHtmlParts = [];
            if (actionCell) {
                actionCell.querySelectorAll('button, a').forEach(btn => {
                    const txt = (btn.textContent || '').trim();
                    const onclickAttr = btn.getAttribute('onclick') || '';
                    const mId = onclickAttr.match(/['"]([^'"]+)['"]/);
                    if (mId && !recordId) recordId = mId[1];

                    if (txt.includes('修改') || txt.includes('改') || txt.includes('作廢')) {
                        const cls = btn.className.includes('btn-')
                            ? btn.className
                            : (txt.includes('作廢') ? 'btn btn-sm btn-outline-danger' : 'btn btn-sm btn-outline-primary');
                        actionHtmlParts.push(
                            `<button type="button" class="${escapeHtml(cls)} py-1 px-2" data-proxy-tr-idx="${idx}" data-proxy-btn-text="${escapeHtml(txt)}">${escapeHtml(txt)}</button>`
                        );
                    }
                });
            }

            if (!recordId && rawRecords[idx]) {
                recordId = String(rawRecords[idx].id ?? rawRecords[idx].tx_id ?? rawRecords[idx].record_id ?? idx);
            }

            const detailBtnHtml = `<button type="button" class="btn btn-sm btn-outline-dark py-1 px-2" onclick="openMobileTransferDetailModal('${escapeJsSingleQuote(recordId || String(idx))}')">詳細</button>`;
            const allActionHtml = [detailBtnHtml, ...actionHtmlParts].join('');

            return `
                <div class="bg-white border rounded-3 p-3 mb-2 shadow-sm ${isVoid ? 'opacity-75 bg-light' : ''}">
                    <div class="d-flex justify-content-between align-items-start gap-2 mb-1">
                        <div class="fw-bold text-dark">${escapeHtml(drugStr)}</div>
                        <span class="badge ${isVoid ? 'bg-secondary' : 'bg-primary'}">${escapeHtml(statusStr || '正常')}</span>
                    </div>
                    <div class="small text-muted mb-1">
                        <span class="font-monospace">${escapeHtml(timeStr)}</span>｜<span>${escapeHtml(flowStr)}</span>
                    </div>
                    <div class="d-flex flex-wrap justify-content-between align-items-center small mb-2 gap-1">
                        <span>數量：<strong class="text-primary">${escapeHtml(qtyStr)}</strong>｜結存：<strong>${escapeHtml(balStr)}</strong></span>
                        <span>藥師：${escapeHtml(opStr)}</span>
                    </div>
                    <div class="small text-muted mb-2">
                        領／退藥號：<span class="font-monospace">${escapeHtml(orderStr)}</span>｜病歷號：<span class="font-monospace">${escapeHtml(patientStr)}</span>
                    </div>
                    <div class="d-flex justify-content-end gap-2 pt-2 border-top">
                        ${allActionHtml}
                    </div>
                </div>
            `;
        }).join('');

        cardContainer.querySelectorAll('[data-proxy-tr-idx]').forEach(proxyBtn => {
            proxyBtn.addEventListener('click', () => {
                const trIdx = parseInt(proxyBtn.getAttribute('data-proxy-tr-idx'), 10);
                const targetText = proxyBtn.getAttribute('data-proxy-btn-text') || '';
                const srcTr = trList[trIdx];
                if (!srcTr) return;
                const srcBtn = Array.from(srcTr.querySelectorAll('button, a')).find(
                    el => (el.textContent || '').trim() === targetText
                );
                srcBtn?.click();
            });
        });
    }

    function observeRecentTransferTable() {
        const tbody = document.getElementById('recentTwoDaysTransferBody');
        if (!tbody) return;

        if (recentTransferObserver) {
            recentTransferObserver.disconnect();
        }

        recentTransferObserver = new MutationObserver(() => {
            if (isMobileModeActive()) {
                renderMobileTransferCardsFromTable();
            }
        });

        recentTransferObserver.observe(tbody, {
            childList: true,
            subtree: true,
            characterData: true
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
        observeRecentTransferTable();
        window.initTransferSection?.();
        window.loadRecentTwoDaysTransfers?.();
        renderMobileTransferCardsFromTable();
    }

    function restoreTransferPaneToDesktop() {
        const pane = document.getElementById('mobileTransferPane');
        const desktopTransferContent = document.getElementById('content-transfer');
        if (!pane || !desktopTransferContent) return;

        const tbody = document.getElementById('recentTwoDaysTransferBody');
        const tableWrap = tbody?.closest('.table-responsive');
        const cardContainer = document.getElementById('mobileRecentTransferCards');
        if (tableWrap) tableWrap.classList.remove('d-none');
        if (cardContainer) cardContainer.classList.add('d-none');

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
        if (isStoppingScanner) return;
        isStoppingScanner = true;
        isCameraScanning = false;

        try {
            if (scanRafId) {
                cancelAnimationFrame(scanRafId);
                scanRafId = null;
            }

            if (cameraStream) {
                try {
                    cameraStream.getTracks().forEach(track => {
                        try { track.stop(); } catch (_) {}
                    });
                } catch (_) {}
                cameraStream = null;
            }

            const videoEl = document.getElementById('mobileScanVideo');
            if (videoEl) {
                try { videoEl.pause(); } catch (_) {}
                videoEl.srcObject = null;
                videoEl.classList.add('d-none');
            }

            if (html5QrScanner) {
                try {
                    await html5QrScanner.stop();
                } catch (_) {}
                try {
                    await html5QrScanner.clear();
                } catch (_) {}
                html5QrScanner = null;
            }

            const qrRegion = document.getElementById('mobileHtml5QrRegion');
            if (qrRegion) {
                qrRegion.innerHTML = '';
                qrRegion.classList.add('d-none');
            }

            // 給行動裝置硬體一點時間釋放相機資源，避免連續開關撞鎖
            await new Promise(resolve => setTimeout(resolve, 120));
        } finally {
            isStoppingScanner = false;
        }
    }

    async function closeMobileCameraModalAndStop() {
        isCameraScanning = false;
        if (scanRafId) {
            cancelAnimationFrame(scanRafId);
            scanRafId = null;
        }
        hideBootstrapModalById('mobileCameraScanModal');
        await stopMobileBarcodeScanner();
    }

    async function openMobileBarcodeScanner(targetInputId = 'barcodeInput') {
        scanTargetInputId = targetInputId;
        const modalEl = document.getElementById('mobileCameraScanModal');
        const statusEl = document.getElementById('mobileScanStatusText');
        const videoEl = document.getElementById('mobileScanVideo');
        const qrRegion = document.getElementById('mobileHtml5QrRegion');
        if (!modalEl) return;

        await stopMobileBarcodeScanner();
        showBootstrapModalById('mobileCameraScanModal');
        if (statusEl) statusEl.textContent = '正在啟動後置相機（2D 條碼優先）...';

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

                const stream = await navigator.mediaDevices.getUserMedia({
                    video: {
                        facingMode: { ideal: 'environment' },
                        width: { ideal: 1280 },
                        height: { ideal: 720 }
                    },
                    audio: false
                });

                if (!isCameraScanning) {
                    stream.getTracks().forEach(t => t.stop());
                    return;
                }

                cameraStream = stream;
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
                        if (isCameraScanning && Array.isArray(codes) && codes.length > 0 && codes[0].rawValue) {
                            const foundVal = String(codes[0].rawValue).trim();
                            await closeMobileCameraModalAndStop();
                            applyScannedBarcodeValue(foundVal);
                            return;
                        }
                    } catch (_) {}
                    if (isCameraScanning) scanRafId = requestAnimationFrame(tick);
                };
                scanRafId = requestAnimationFrame(tick);
                return;
            } catch (err) {
                await stopMobileBarcodeScanner();
                isCameraScanning = true;
                if (statusEl && err?.name === 'NotAllowedError') {
                    statusEl.textContent = '相機權限被拒絕，請至瀏覽器或手機設定允許相機權限後再試一次。';
                    return;
                }
            }
        }

        const loaded = await ensureHtml5QrcodeLoaded();
        if (loaded && qrRegion && isCameraScanning) {
            try {
                qrRegion.classList.remove('d-none');
                const scanner = new window.Html5Qrcode('mobileHtml5QrRegion');
                html5QrScanner = scanner;

                const formatsToSupport = window.Html5QrcodeSupportedFormats
                    ? [
                        window.Html5QrcodeSupportedFormats.QR_CODE,
                        window.Html5QrcodeSupportedFormats.DATA_MATRIX,
                        window.Html5QrcodeSupportedFormats.AZTEC,
                        window.Html5QrcodeSupportedFormats.PDF_417
                    ]
                    : undefined;

                await scanner.start(
                    { facingMode: 'environment' },
                    { fps: 10, qrbox: { width: 240, height: 240 }, formatsToSupport },
                    async (decodedText) => {
                        if (!isCameraScanning) return;
                        const cleanText = String(decodedText || '').trim();
                        if (!cleanText) return;
                        await closeMobileCameraModalAndStop();
                        applyScannedBarcodeValue(cleanText);
                    },
                    () => {}
                );
                if (statusEl) statusEl.textContent = '請對準 2D 條碼進行掃描...';
                return;
            } catch (err) {
                await stopMobileBarcodeScanner();
                if (statusEl) {
                    statusEl.textContent = `相機啟動失敗（${err?.name || err?.message || '裝置忙碌'}），請關閉後重試。`;
                }
                return;
            }
        }

        if (statusEl) {
            statusEl.textContent = '無法啟動相機或目前瀏覽器不支援相機 2D 掃碼，請確認已授權相機權限並使用 HTTPS。';
        }
    }

    window.openMobileDrugBalanceDetailModal = async function (stationName, invCode, drugName) {
        const st = String(stationName || activeBalanceStation || '').trim();
        const invUpper = String(invCode || '').trim().toUpperCase();
        const modalEl = document.getElementById('mobileDetailModal');
        const titleEl = document.getElementById('mobileDetailModalTitle');
        const bodyEl = document.getElementById('mobileDetailModalBody');
        if (!modalEl || !titleEl || !bodyEl) return;

        titleEl.textContent = `📋 調劑／調撥紀錄（唯讀）：${drugName || invUpper}`;
        bodyEl.innerHTML = '<div class="text-center text-muted py-4">正在讀取調劑與調撥紀錄...</div>';
        showBootstrapModalById('mobileDetailModal');

        try {
            const todayStr = nowTaipeiStr().substring(0, 10);
            const rows = await API.get('getTransactions', {
                startDate: todayStr,
                endDate: todayStr,
                category: '全部',
                isCtrl: '1'
            });

            const matched = (Array.isArray(rows) ? rows : [])
                .filter(tx => {
                    if (!tx || tx.record_status === '已作廢') return false;
                    if (String(tx.inv_code || '').trim().toUpperCase() !== invUpper) return false;
                    return calcSignedDeltaForStation(tx, st) !== 0;
                })
                .sort((a, b) => toTaipeiTimeStr(b.created_at).localeCompare(toTaipeiTimeStr(a.created_at)));

            const stationRows = balanceCacheByStation[st] || [];
            const curRow = stationRows.find(r => String(r.inv_code || '').trim().toUpperCase() === invUpper);
            const curBal = Number(curRow?.balance ?? 0);
            const curNet = Number((todayNetByStation[st] || {})[invUpper] ?? 0);

            const summaryHtml = `
                <div class="alert alert-light border py-2 px-3 mb-2 d-flex justify-content-between align-items-center">
                    <div>
                        <div><strong>單位：</strong>${escapeHtml(st)}</div>
                        <div><strong>代碼：</strong><span class="font-monospace">${escapeHtml(invUpper)}</span></div>
                    </div>
                    <div class="text-end">
                        <div><strong>即時結存：</strong><span class="fw-bold text-primary">${escapeHtml(String(curBal))}</span></div>
                        <div class="small text-muted">今日淨異動：${escapeHtml(curNet > 0 ? `+${curNet}` : String(curNet))}</div>
                    </div>
                </div>
                <div class="small text-muted mb-2">※ 此視窗僅供瀏覽，無法修改或作廢紀錄。</div>
            `;

            if (!matched.length) {
                bodyEl.innerHTML = summaryHtml + '<div class="text-center text-muted py-3 border rounded bg-light">今日尚無此藥品的調劑或調撥紀錄</div>';
                return;
            }

            const itemsHtml = matched.map(tx => {
                const ts = toTaipeiTimeStr(tx.created_at);
                const cat = String(tx.record_category || '').trim();
                const delta = calcSignedDeltaForStation(tx, st);
                const deltaText = delta > 0 ? `+${delta}` : String(delta);
                const deltaCls = delta < 0 ? 'text-danger' : 'text-success';
                const detailLine = cat === '調撥'
                    ? `${escapeHtml(tx.out_dept || '-')} ➔ ${escapeHtml(tx.in_dept || '-')}`
                    : `${escapeHtml(tx.action_type || '調劑')}${tx.prescribe_no ? `｜單號：${escapeHtml(tx.prescribe_no)}` : ''}`;

                return `
                    <div class="border rounded p-2 mb-2 bg-white">
                        <div class="d-flex justify-content-between align-items-center">
                            <span class="badge ${cat === '調撥' ? 'bg-primary' : 'bg-danger'}">${escapeHtml(cat || '紀錄')}</span>
                            <span class="font-monospace text-muted">${escapeHtml(ts)}</span>
                        </div>
                        <div class="mt-1 fw-bold">${detailLine}</div>
                        <div class="d-flex justify-content-between align-items-center mt-1">
                            <span class="text-muted">藥師：${escapeHtml(tx.operator_name || tx.operator_emp_id || '-')}</span>
                            <span class="fw-bold ${deltaCls}">變動：${escapeHtml(deltaText)}</span>
                        </div>
                    </div>
                `;
            }).join('');

            bodyEl.innerHTML = summaryHtml + itemsHtml;
        } catch (err) {
            bodyEl.innerHTML = `<div class="alert alert-danger mb-0">讀取紀錄失敗：${escapeHtml(err.message || '網路異常')}</div>`;
        }
    };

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
                    <div class="d-flex justify-content-end mt-2 pt-2 border-top">
                        <button type="button"
                            class="btn btn-sm btn-outline-dark py-1 px-2"
                            onclick="openMobileDrugBalanceDetailModal('${escapeJsSingleQuote(activeBalanceStation)}', '${escapeJsSingleQuote(invUpper)}', '${escapeJsSingleQuote(item.drug_name || invUpper)}')">
                            詳細
                        </button>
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

        document.getElementById('mobileLogoutBtn')?.addEventListener('click', async () => {
            await closeMobileCameraModalAndStop();
            localStorage.removeItem(STORAGE_MODE_KEY);
            if (typeof window.handleLogout === 'function') {
                window.handleLogout();
            } else {
                location.reload();
            }
        });

        const camModalEl = document.getElementById('mobileCameraScanModal');
        camModalEl?.addEventListener('hidden.bs.modal', () => {
            stopMobileBarcodeScanner();
        });
        document.getElementById('closeMobileCameraBtn')?.addEventListener('click', () => {
            closeMobileCameraModalAndStop();
        });
        document.getElementById('cancelMobileCameraBtn')?.addEventListener('click', () => {
            closeMobileCameraModalAndStop();
        });

        document.getElementById('closeMobileDetailBtn')?.addEventListener('click', () => {
            hideBootstrapModalById('mobileDetailModal');
        });
        document.getElementById('cancelMobileDetailBtn')?.addEventListener('click', () => {
            hideBootstrapModalById('mobileDetailModal');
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
        await closeMobileCameraModalAndStop();
        restoreTransferPaneToDesktop();
        document.getElementById('mobileModeShell')?.classList.add('d-none');
        setDesktopShellHidden(false);
        window.switchTab?.('transfer');
    };

    function resetPendingLoginMode() {
        window.__pendingLoginMode = null;
    }

    window.resetMobileLoginModePending = resetPendingLoginMode;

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
        resetPendingLoginMode();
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
