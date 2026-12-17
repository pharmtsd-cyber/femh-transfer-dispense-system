// js/header_quick_tools.js
(function () {
    const SESSION_KEY = 'femh_pharmacy_keep_session_v1';
    const DEFAULT_STATIONS = ['門診藥局', '住院藥局', '急診藥局', '調配藥局'];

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

    function resolveUserDeptName(userObj) {
        const u = userObj || {};
        const deptDom = String(document.getElementById('userDeptDisplay')?.textContent || '').trim();
        return String(
            u.department ||
            u.dept ||
            u.dept_name ||
            deptDom ||
            u.station ||
            ''
        ).trim();
    }

    function saveSessionBeforeUpdate() {
        const curStation = (window.currentUser?.station || document.getElementById('stationSelect')?.value || '').trim();
        const deptName = resolveUserDeptName(window.currentUser);
        const userObj = window.currentUser
            ? {
                ...window.currentUser,
                department: deptName,
                station: curStation
            }
            : (curStation ? { name: '', department: deptName, station: curStation } : null);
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

    function getAllSelectableStations() {
        const set = new Set(DEFAULT_STATIONS);
        const sel = document.getElementById('stationSelect');
        if (sel) {
            Array.from(sel.options || []).forEach(opt => {
                const v = String(opt.value || '').trim();
                if (v) set.add(v);
            });
        }
        const curSt = String(window.currentUser?.station || '').trim();
        if (curSt) set.add(curSt);
        return Array.from(set);
    }

    // 選完並按「確認切換」後再驗收權限（比照登入權限邏輯，免輸入密碼）
    function verifyStationPermission(targetStation) {
        const nextSt = String(targetStation || '').trim();
        if (!nextSt) return { allowed: false, reason: '未選擇藥局單位' };

        const u = window.currentUser || {};
        if (typeof window.verifyStationSwitchPermission === 'function') {
            const custom = window.verifyStationSwitchPermission(nextSt, u);
            if (typeof custom === 'boolean') {
                return { allowed: custom, reason: custom ? '' : `您的帳號無權限切換至「${nextSt}」` };
            }
            if (custom && typeof custom === 'object') {
                return {
                    allowed: Boolean(custom.allowed),
                    reason: String(custom.reason || `您的帳號無權限切換至「${nextSt}」`)
                };
            }
        }

        const isAdminOrLead = Boolean(u.is_admin) ||
            String(u.mgmt_role || '').includes('組長') ||
            String(u.mgmt_role || '').includes('主管') ||
            String(u.department || '').includes('藥品管理組');

        if (isAdminOrLead) {
            return { allowed: true, reason: '' };
        }

        const dept = String(u.department || '').trim();
        const loginStation = String(u.station || '').trim();

        if (!dept && !loginStation) {
            return { allowed: true, reason: '' };
        }

        if (loginStation === nextSt || dept.includes(nextSt)) {
            return { allowed: true, reason: '' };
        }

        return {
            allowed: false,
            reason: `您的登入身分／部門（${dept || loginStation || '未註明'}）未開放切換至「${nextSt}」`
        };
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
        const selectableStations = getAllSelectableStations();
        const currentStation = (window.currentUser?.station || document.getElementById('stationSelect')?.value || '').trim();

        if (typeof Swal === 'undefined' || typeof Swal.fire !== 'function') {
            const tip = `請輸入要切換的藥局：\n${selectableStations.join('、')}`;
            const picked = window.prompt(tip, currentStation || selectableStations[0] || '');
            const cleanPicked = String(picked || '').trim();
            if (!cleanPicked || cleanPicked === currentStation) return;
            const check = verifyStationPermission(cleanPicked);
            if (!check.allowed) {
                window.alert(check.reason || '無此藥局切換權限');
                return;
            }
            await applyStationChange(cleanPicked);
            return;
        }

        const optionsHtml = selectableStations.map(st => {
            const activeTag = st === currentStation ? '（目前）' : '';
            return `<option value="${escapeHtmlSimple(st)}" ${st === currentStation ? 'selected' : ''}>${escapeHtmlSimple(st)}${activeTag}</option>`;
        }).join('');

        const res = await Swal.fire({
            title: '切換作業藥局',
            html: `
                <div class="text-start small">
                    <div class="mb-2 text-muted">請選擇要切換的藥局單位，按「確認切換」後將驗收權限：</div>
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

        if (!res.isConfirmed || !res.value) return;

        const chosenStation = res.value;
        if (chosenStation === currentStation) return;

        const perm = verifyStationPermission(chosenStation);
        if (!perm.allowed) {
            await Swal.fire({
                icon: 'error',
                title: '權限不足，無法切換',
                text: perm.reason || `您的帳號無權限切換至「${chosenStation}」`,
                confirmButtonText: '確定',
                confirmButtonColor: '#dc3545'
            });
            return;
        }

        await applyStationChange(chosenStation);

        await Swal.fire({
            icon: 'success',
            title: `已切換至「${chosenStation}」`,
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

        const deptName = resolveUserDeptName(parsed.user);
        parsed.user.department = deptName;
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
        if (deptEl) deptEl.textContent = deptName;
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

        // 分頁初始化後再確保名字旁工作單位不會被清空
        const deptElAfter = document.getElementById('userDeptDisplay');
        if (deptElAfter && deptName && !String(deptElAfter.textContent || '').trim()) {
            deptElAfter.textContent = deptName;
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
