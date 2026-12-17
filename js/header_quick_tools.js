// js/header_quick_tools.js
(function () {
    const SESSION_KEY = 'femh_pharmacy_keep_session_v1';
    const ALL_PHARMACY_STATIONS = ['門診藥局', '住院藥局', '急診藥局', '調配藥局'];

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

    function saveSessionBeforeUpdate() {
        const curStation = (window.currentUser?.station || document.getElementById('stationSelect')?.value || '').trim();
        const userObj = window.currentUser
            ? { ...window.currentUser, station: curStation }
            : (curStation ? { name: '', department: '', station: curStation } : null);
        if (!userObj) return;

        const payload = {
            savedAt: Date.now(),
            user: userObj,
            workMode: window.workMode || 'lock',
            activeTab: getActiveTabName()
        };
        try {
            sessionStorage.setItem(SESSION_KEY, JSON.stringify(payload));
        } catch (_) {}
    }

    async function refreshCurrentTabAfterStationSwitch() {
        const tab = getActiveTabName();
        window.applyTransferDefaultDepts?.();
        if (tab === 'transfer') {
            window.initTransferModule?.();
        } else if (tab === 'ctrl-drug') {
            window.initCtrlDrugSection?.();
        } else if (tab === 'ctrl-return') {
            window.initCtrlReturnSection?.();
        } else if (tab === 'ctrl-history') {
            await window.fetchCtrlHistoryFromDB?.();
        } else if (tab === 'ctrl-handover-history') {
            await window.initCtrlHandoverHistorySection?.();
        } else if (tab === 'ctrl-handover') {
            await window.initCtrlHandoverSection?.();
        } else if (tab === 'ctrl-print-report') {
            await window.initCtrlPrintReportView?.();
        } else if (tab === 'ctrl-query-only') {
            await window.initCtrlQueryOnlySection?.();
        } else if (tab === 'export-summary') {
            await window.initExportSummarySection?.();
        } else if (tab === 'sap-summary') {
            await window.initSapSummarySection?.();
        } else if (tab === 'loss-list') {
            await window.initLossListView?.();
        } else if (tab === 'ctrl-store-transfer') {
            await window.initCtrlStoreTransferSection?.();
        } else if (tab === 'ctrl-amp-pre-sap') {
            await window.initCtrlAmpPreSapSection?.();
        }
    }

    function syncStationBadgeText() {
        const badge = document.getElementById('userStationBadge');
        if (!badge) return;
        const st = (window.currentUser?.station || document.getElementById('stationSelect')?.value || '').trim();
        const nextText = st ? `📍 ${st} ▾` : '📍 藥局 ▾';
        if (badge.textContent !== nextText) {
            badge.textContent = nextText;
        }
        badge.style.cursor = 'pointer';
        badge.style.pointerEvents = 'auto';
        badge.style.position = 'relative';
        badge.style.zIndex = '20';
    }

    function getAllowedStationsForCurrentUser() {
        const u = window.currentUser || {};
        if (typeof window.getAllowedStationsForUser === 'function') {
            const customList = window.getAllowedStationsForUser(u);
            if (Array.isArray(customList) && customList.length) {
                return Array.from(new Set(customList.map(s => String(s || '').trim()).filter(Boolean)));
            }
        }

        const isAdminOrLead = Boolean(u.is_admin) ||
            String(u.mgmt_role || '').includes('組長') ||
            String(u.mgmt_role || '').includes('主管') ||
            String(u.department || '').includes('藥品管理組');

        if (isAdminOrLead) {
            return [...ALL_PHARMACY_STATIONS];
        }

        const allowed = new Set();
        const dept = String(u.department || '').trim();
        const curSt = String(u.station || document.getElementById('stationSelect')?.value || '').trim();

        ALL_PHARMACY_STATIONS.forEach(st => {
            if (dept.includes(st) || curSt === st) allowed.add(st);
        });
        if (curSt) allowed.add(curSt);
        if (!allowed.size) {
            return [...ALL_PHARMACY_STATIONS];
        }
        return Array.from(allowed);
    }

    async function applyStationChange(nextStation) {
        if (!nextStation) return;
        if (!window.currentUser) window.currentUser = {};
        window.currentUser.station = nextStation;

        const stationSelect = document.getElementById('stationSelect');
        if (stationSelect) {
            if (!Array.from(stationSelect.options).some(o => o.value === nextStation)) {
                const opt = document.createElement('option');
                opt.value = nextStation;
                opt.textContent = nextStation;
                stationSelect.appendChild(opt);
            }
            stationSelect.value = nextStation;
        }

        syncStationBadgeText();
        await refreshCurrentTabAfterStationSwitch();
    }

    async function handleStationBadgeClick() {
        const allowedStations = getAllowedStationsForCurrentUser();
        const currentStation = (window.currentUser?.station || document.getElementById('stationSelect')?.value || '').trim();

        if (typeof Swal === 'undefined' || typeof Swal.fire !== 'function') {
            const tip = `請輸入要切換的藥局：\n${allowedStations.join('、')}`;
            const picked = window.prompt(tip, currentStation || allowedStations[0] || '');
            const cleanPicked = String(picked || '').trim();
            if (cleanPicked && allowedStations.includes(cleanPicked) && cleanPicked !== currentStation) {
                await applyStationChange(cleanPicked);
            }
            return;
        }

        const optionsHtml = allowedStations.map(st => {
            const activeTag = st === currentStation ? '（目前）' : '';
            return `<option value="${escapeHtmlSimple(st)}" ${st === currentStation ? 'selected' : ''}>${escapeHtmlSimple(st)}${activeTag}</option>`;
        }).join('');

        const res = await Swal.fire({
            title: '切換作業藥局',
            html: `
                <div class="text-start small">
                    <div class="mb-2 text-muted">選擇您有權限切換的藥局單位：</div>
                    <select id="swalQuickStationSelect" class="form-select form-select-sm fw-bold">
                        ${optionsHtml}
                    </select>
                </div>
            `,
            showCancelButton: true,
            confirmButtonText: '確認切換',
            cancelButtonText: '取消',
            confirmButtonColor: '#0d6efd',
            preConfirm: () => {
                const val = String(document.getElementById('swalQuickStationSelect')?.value || '').trim();
                if (!val) {
                    Swal.showValidationMessage('請選擇藥局單位');
                    return false;
                }
                return val;
            }
        });

        if (!res.isConfirmed || !res.value || res.value === currentStation) return;

        await applyStationChange(res.value);

        await Swal.fire({
            icon: 'success',
            title: `已切換至「${res.value}」`,
            timer: 1000,
            showConfirmButton: false
        });
    }

    async function handleUpdateSystemClick() {
        if (typeof Swal === 'undefined' || typeof Swal.fire !== 'function') {
            if (!window.confirm('更新至最新版本？（將保留登入狀態）')) return;
            saveSessionBeforeUpdate();
            const url = new URL(window.location.href);
            url.searchParams.set('_v', String(Date.now()));
            window.location.replace(url.toString());
            return;
        }

        const confirmRes = await Swal.fire({
            icon: 'question',
            title: '更新至最新版本？',
            text: '將保留目前登入狀態並重新載入最新程式，不會回到登入畫面。',
            showCancelButton: true,
            confirmButtonText: '立即更新',
            cancelButtonText: '取消',
            confirmButtonColor: '#0d6efd'
        });
        if (!confirmRes.isConfirmed) return;

        saveSessionBeforeUpdate();
        const url = new URL(window.location.href);
        url.searchParams.set('_v', String(Date.now()));
        window.location.replace(url.toString());
    }

    async function tryRestoreSavedSession() {
        let raw = '';
        try {
            raw = sessionStorage.getItem(SESSION_KEY) || '';
            if (raw) sessionStorage.removeItem(SESSION_KEY);
        } catch (_) {}

        if (!raw) return;

        let parsed = null;
        try {
            parsed = JSON.parse(raw);
        } catch (_) {
            return;
        }

        if (!parsed?.user || !parsed?.savedAt || (Date.now() - Number(parsed.savedAt)) > 15 * 60 * 1000) {
            return;
        }

        window.currentUser = parsed.user;
        if (parsed.workMode) {
            window.workMode = parsed.workMode;
        }

        document.getElementById('loginSection')?.classList.add('hidden');
        document.getElementById('mainSection')?.classList.remove('hidden');
        document.getElementById('headerUserInfo')?.classList.remove('hidden');
        document.getElementById('sidebarToggleBtn')?.classList.remove('hidden');

        const nameEl = document.getElementById('userNameDisplay');
        const deptEl = document.getElementById('userDeptDisplay');
        const roleEl = document.getElementById('userRoleBadge');
        if (nameEl) nameEl.textContent = parsed.user.name || '';
        if (deptEl) deptEl.textContent = parsed.user.department || '';
        if (roleEl) roleEl.textContent = parsed.user.mgmt_role || (parsed.user.is_admin ? '管理員' : '藥師');

        const stationSelect = document.getElementById('stationSelect');
        if (stationSelect && parsed.user.station) {
            if (!Array.from(stationSelect.options).some(o => o.value === parsed.user.station)) {
                const opt = document.createElement('option');
                opt.value = parsed.user.station;
                opt.textContent = parsed.user.station;
                stationSelect.appendChild(opt);
            }
            stationSelect.value = parsed.user.station;
        }

        syncStationBadgeText();

        if (parsed.activeTab && typeof window.switchTab === 'function') {
            await window.switchTab(parsed.activeTab);
        } else {
            await refreshCurrentTabAfterStationSwitch();
        }
    }

    function bindDirectHeaderElements() {
        const updateBtn = document.getElementById('headerUpdateSystemBtn');
        if (updateBtn && updateBtn.dataset.boundQuickUpdate !== '1') {
            updateBtn.dataset.boundQuickUpdate = '1';
            updateBtn.addEventListener('click', (e) => {
                e.preventDefault();
                handleUpdateSystemClick();
            });
        }

        const badge = document.getElementById('userStationBadge');
        if (badge && badge.dataset.boundQuickStation !== '1') {
            badge.dataset.boundQuickStation = '1';
            badge.addEventListener('click', (e) => {
                e.preventDefault();
                handleStationBadgeClick();
            });
        }
        syncStationBadgeText();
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
        bindDirectHeaderElements();

        const observer = new MutationObserver(() => bindDirectHeaderElements());
        const headerEl = document.querySelector('header.academic-header') || document.body;
        if (headerEl) {
            observer.observe(headerEl, { childList: true, characterData: true, subtree: true });
        }

        setTimeout(() => {
            tryRestoreSavedSession();
            bindDirectHeaderElements();
        }, 120);
    });
})();
