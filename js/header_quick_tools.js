// js/header_quick_tools.js
(function () {
    const AUTO_RELOGIN_KEY = 'femh_pharmacy_auto_relogin_v1';
    const SWITCH_STATION_KEY = 'femh_pharmacy_switch_station_v1';
    const DEFAULT_STATIONS = ['門診藥局', '住院藥局', '急診藥局', '調配藥局', '藥品管理組'];

    function escapeHtmlSimple(v) {
        if (window.API && typeof window.API.escapeHtml === 'function') {
            return window.API.escapeHtml(v);
        }
        return String(v ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function getActiveTabName() {
        const activeLink = document.querySelector('#mainTabs .nav-link.active');
        if (activeLink?.dataset?.tab) return activeLink.dataset.tab;
        const visibleSection = Array.from(document.querySelectorAll('[id^="content-"]'))
            .find(el => !el.classList.contains('hidden'));
        return visibleSection ? visibleSection.id.replace(/^content-/, '') : 'transfer';
    }

    function getCurrentEmpId() {
        return String(
            window.currentUser?.user_id ||
            window.currentUser?.empId ||
            document.getElementById('empIdInput')?.value ||
            ''
        ).trim();
    }

    function getCurrentPassword() {
        return String(
            window.currentUser?.password ||
            window.currentUser?.sec_key ||
            document.getElementById('pwdInput')?.value ||
            ''
        );
    }

    function getCurrentStation() {
        return String(
            window.currentUser?.station ||
            document.getElementById('stationSelect')?.value ||
            ''
        ).trim();
    }

    function getAllSelectableStations() {
        const set = new Set(DEFAULT_STATIONS);
        const sel = document.getElementById('stationSelect');
        if (sel) {
            Array.from(sel.options || []).forEach(opt => {
                const v = String(opt.value || '').trim();
                if (v) set.add(v);
            });
        }
        const curSt = getCurrentStation();
        if (curSt) set.add(curSt);
        return Array.from(set);
    }

    function triggerRealLoginVerification({ station, empId, password }) {
        const stationSel = document.getElementById('stationSelect');
        const empInp = document.getElementById('empIdInput');
        const pwdInp = document.getElementById('pwdInput');
        const form = document.getElementById('loginForm');
        const loginBtn = document.getElementById('loginBtn');

        if (station && stationSel) {
            if (!Array.from(stationSel.options).some(o => o.value === station)) {
                const opt = document.createElement('option');
                opt.value = station;
                opt.textContent = station;
                stationSel.appendChild(opt);
            }
            stationSel.value = station;
            stationSel.dispatchEvent(new Event('change', { bubbles: true }));
        }

        if (empInp && empId !== undefined && empId !== null) {
            empInp.value = String(empId);
            empInp.dispatchEvent(new Event('input', { bubbles: true }));
            empInp.dispatchEvent(new Event('change', { bubbles: true }));
        }

        if (pwdInp && password !== undefined && password !== null) {
            pwdInp.value = String(password);
            pwdInp.dispatchEvent(new Event('input', { bubbles: true }));
            pwdInp.dispatchEvent(new Event('change', { bubbles: true }));
        }

        if (form && typeof form.requestSubmit === 'function') {
            form.requestSubmit(loginBtn || undefined);
        } else if (loginBtn) {
            loginBtn.click();
        } else if (form) {
            form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        }
    }

    function syncStationBadgeText() {
        const badge = document.getElementById('userStationBadge');
        if (!badge) return;
        const st = getCurrentStation();
        const nextText = st ? `📍 ${st} ▾` : '📍 藥局 ▾';
        if (badge.textContent !== nextText) {
            badge.textContent = nextText;
        }
        badge.style.cursor = 'pointer';
        badge.style.pointerEvents = 'auto';
        badge.style.position = 'relative';
        badge.style.zIndex = '20';
    }

    // 1. 點選藥局標籤：彈窗與登入首頁相同模組，員編與密碼隱藏，選好單位後執行登入驗證
    async function handleStationBadgeClick() {
        const empId = getCurrentEmpId();
        const password = getCurrentPassword();
        const currentStation = getCurrentStation();
        const selectableStations = getAllSelectableStations();

        if (!empId) {
            await Swal.fire('缺少登入資訊', '無法取得目前登入者的員工編號，請重新登入。', 'warning');
            return;
        }

        if (!password) {
            await Swal.fire('需重新登入', '目前工作階段未保留密碼，將帶您返回登入首頁。', 'info');
            document.getElementById('logoutBtn')?.click();
            return;
        }

        const optionsHtml = selectableStations.map(st => {
            const activeTag = st === currentStation ? '（目前）' : '';
            return `<option value="${escapeHtmlSimple(st)}" ${st === currentStation ? 'selected' : ''}>${escapeHtmlSimple(st)}${activeTag}</option>`;
        }).join('');

        const res = await Swal.fire({
            title: '切換作業單位',
            html: `
                <form id="swalStationSwitchLoginForm" class="text-start">
                    <div class="mb-3">
                        <label for="swalSwitchStationSelect" class="form-label fw-bold">📍 本機作業單位 (藥學部)</label>
                        <select class="form-select form-select-lg bg-light border-secondary" id="swalSwitchStationSelect">
                            ${optionsHtml}
                        </select>
                    </div>
                    <div class="mb-3 d-none">
                        <input type="text" id="swalHiddenEmpId" value="${escapeHtmlSimple(empId)}">
                    </div>
                    <div class="mb-3 d-none">
                        <input type="password" id="swalHiddenPwd" value="${escapeHtmlSimple(password)}">
                    </div>
                    <div class="small text-muted">已帶入目前登入者身分，選好單位後按「登入驗證」重新進入。</div>
                </form>
            `,
            showCancelButton: true,
            confirmButtonText: '登入驗證',
            cancelButtonText: '取消',
            confirmButtonColor: '#0d6efd',
            didOpen: () => {
                const popup = Swal.getPopup();
                const sel = popup?.querySelector('#swalSwitchStationSelect');
                sel?.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter') {
                        e.preventDefault();
                        Swal.clickConfirm();
                    }
                });
                sel?.focus();
            },
            preConfirm: () => {
                const chosen = String(document.getElementById('swalSwitchStationSelect')?.value || '').trim();
                if (!chosen) {
                    Swal.showValidationMessage('請選擇作業單位');
                    return false;
                }
                return chosen;
            }
        });

        if (!res.isConfirmed || !res.value) return;

        const targetStation = res.value;
        try {
            sessionStorage.setItem(SWITCH_STATION_KEY, JSON.stringify({
                savedAt: Date.now(),
                station: targetStation,
                activeTab: getActiveTabName()
            }));
        } catch (_) {}

        // 先顯示登入首頁區域並透過真實登入驗證流程進入目標單位
        document.getElementById('mainSection')?.classList.add('hidden');
        document.getElementById('loginSection')?.classList.remove('hidden');

        triggerRealLoginVerification({
            station: targetStation,
            empId,
            password
        });
    }

    // 2. 更新系統：強制重新載入（Ctrl+F5 / 清快取重載）後，自動填入目前登入者員編與密碼並點選登入驗證
    async function handleUpdateSystemClick() {
        const empId = getCurrentEmpId();
        const password = getCurrentPassword();
        const station = getCurrentStation();
        const activeTab = getActiveTabName();

        const confirmRes = await Swal.fire({
            icon: 'question',
            title: '更新至最新版本？',
            text: '將強制重新載入最新程式，並自動填入您的員編與密碼執行登入驗證。',
            showCancelButton: true,
            confirmButtonText: '立即更新',
            cancelButtonText: '取消',
            confirmButtonColor: '#0d6efd'
        });
        if (!confirmRes.isConfirmed) return;

        if (empId && password) {
            try {
                sessionStorage.setItem(AUTO_RELOGIN_KEY, JSON.stringify({
                    savedAt: Date.now(),
                    empId,
                    password,
                    station,
                    activeTab
                }));
            } catch (_) {}
        }

        const url = new URL(window.location.href);
        url.searchParams.set('_reload', String(Date.now()));
        window.location.replace(url.toString());
    }

    function consumePendingStationTabRestore() {
        let raw = '';
        try {
            raw = sessionStorage.getItem(SWITCH_STATION_KEY) || '';
            if (raw) sessionStorage.removeItem(SWITCH_STATION_KEY);
        } catch (_) {}
        if (!raw) return;

        try {
            const parsed = JSON.parse(raw);
            if (!parsed?.savedAt || (Date.now() - Number(parsed.savedAt)) > 60 * 1000) return;
            if (parsed.activeTab && typeof window.switchTab === 'function') {
                setTimeout(() => {
                    window.switchTab(parsed.activeTab);
                }, 250);
            }
        } catch (_) {}
    }

    function tryAutoReloginAfterReload() {
        let raw = '';
        try {
            raw = sessionStorage.getItem(AUTO_RELOGIN_KEY) || '';
            if (raw) sessionStorage.removeItem(AUTO_RELOGIN_KEY);
        } catch (_) {}
        if (!raw) return;

        let parsed = null;
        try {
            parsed = JSON.parse(raw);
        } catch (_) {
            return;
        }

        if (!parsed?.empId || !parsed?.password || !parsed?.savedAt || (Date.now() - Number(parsed.savedAt)) > 2 * 60 * 1000) {
            return;
        }

        if (parsed.activeTab) {
            try {
                sessionStorage.setItem(SWITCH_STATION_KEY, JSON.stringify({
                    savedAt: Date.now(),
                    station: parsed.station || '',
                    activeTab: parsed.activeTab
                }));
            } catch (_) {}
        }

        const attemptLogin = (retryCount = 0) => {
            const form = document.getElementById('loginForm');
            const empInp = document.getElementById('empIdInput');
            const pwdInp = document.getElementById('pwdInput');
            if (!form || !empInp || !pwdInp) {
                if (retryCount < 20) {
                    setTimeout(() => attemptLogin(retryCount + 1), 100);
                }
                return;
            }

            document.getElementById('mainSection')?.classList.add('hidden');
            document.getElementById('loginSection')?.classList.remove('hidden');

            triggerRealLoginVerification({
                station: parsed.station || '',
                empId: parsed.empId,
                password: parsed.password
            });
        };

        setTimeout(() => attemptLogin(0), 120);
    }

    document.addEventListener('click', (e) => {
        const target = e.target instanceof Element ? e.target : null;
        if (!target) return;

        const updateBtn = target.closest('#headerUpdateSystemBtn');
        if (updateBtn) {
            e.preventDefault();
            handleUpdateSystemClick();
            return;
        }

        const stationBadge = target.closest('#userStationBadge');
        if (stationBadge) {
            e.preventDefault();
            handleStationBadgeClick();
        }
    }, true);

    document.addEventListener('DOMContentLoaded', () => {
        syncStationBadgeText();
        tryAutoReloginAfterReload();
        consumePendingStationTabRestore();

        const observer = new MutationObserver(() => syncStationBadgeText());
        const headerEl = document.querySelector('header.academic-header') || document.body;
        if (headerEl) {
            observer.observe(headerEl, { childList: true, characterData: true, subtree: true });
        }
    });
})();
