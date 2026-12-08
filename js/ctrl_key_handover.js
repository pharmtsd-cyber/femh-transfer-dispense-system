// js/ctrl_key_handover.js
window.keyHandoverList = [];

function isKeyHandoverStation(stationName) {
    const s = (stationName || '').trim();
    return s === '門診藥局' || s === '住院藥局';
}

function getKeyStationName() {
    return (window.currentUser?.station || document.getElementById('stationSelect')?.value || '').trim();
}

function formatKeyTaipeiNow() {
    if (typeof nowTaipeiStr === 'function') return nowTaipeiStr();
    return new Date(Date.now() + 8 * 3600 * 1000)
        .toISOString()
        .replace('T', ' ')
        .substring(0, 19);
}

function formatKeyTaipeiTime(raw) {
    if (!raw) return '';
    if (typeof toTaipeiTimeStr === 'function') return toTaipeiTimeStr(raw);
    const str = String(raw).trim();
    const matchLocal = str.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})/);
    return matchLocal ? `${matchLocal[1]} ${matchLocal[2]}` : str;
}

function normalizeKeyShiftType(rawShift) {
    const s = (rawShift || '').trim();
    if (s === '開門班' || s === '開台交接') return '開門班';
    if (s === '關門班' || s === '當日結算交接') return '關門班';
    if (s === '交接班' || s === '換班交接') return '交接班';
    return s;
}

function loadLocalKeyHandovers(station) {
    try {
        const raw = localStorage.getItem(`femh_ctrl_key_handover_${station}`);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
        return [];
    }
}

function saveLocalKeyHandovers(station, list) {
    try {
        localStorage.setItem(`femh_ctrl_key_handover_${station}`, JSON.stringify(list || []));
    } catch (_) {
        // ignore storage quota errors
    }
}

function getEffectivePharmacistName(rec, role) {
    if (!rec) return '';
    if (role === 'open') {
        return rec.receiver_name || rec.handover_name || rec.handover_emp_id || '';
    }
    return rec.receiver_name || rec.handover_name || rec.handover_emp_id || '';
}

function getEffectiveShiftTime(rec) {
    if (!rec) return '';
    return formatKeyTaipeiTime(rec.completed_at || rec.locked_end || rec.updated_at || rec.created_at || '');
}

/**
 * 依交接班紀錄同步每日鑰匙交接資料（開門班／關門班完成、更新或作廢時連動）
 */
window.syncKeyHandoverWithHandoverList = function(stationOverride, handoverListOverride) {
    const station = (stationOverride || getKeyStationName() || '').trim();
    if (!isKeyHandoverStation(station)) {
        window.keyHandoverList = [];
        renderKeyHandoverTable();
        window.evaluateKeyLockForStation?.(station);
        return [];
    }

    const list = Array.isArray(handoverListOverride) ? handoverListOverride : (window.handoverList || []);
    const records = loadLocalKeyHandovers(station);
    const byDateMap = new Map();

    records.forEach(r => {
        if (r && r.date) byDateMap.set(r.date, { ...r });
    });

    // 依時間由舊到新處理已完成交接紀錄，以最新一筆有效「開門班」與「關門班」覆寫該日欄位；
    // 若該日開門班或關門班皆已作廢，則清空對應藥師與時間。
    const sortedAsc = [...list].sort((a, b) => {
        const ta = formatKeyTaipeiTime(a.locked_end || a.completed_at || a.created_at);
        const tb = formatKeyTaipeiTime(b.locked_end || b.completed_at || b.created_at);
        return ta.localeCompare(tb);
    });

    // 先收集各日期最新有效的開門班／關門班
    const latestOpenByDate = new Map();
    const latestCloseByDate = new Map();

    sortedAsc.forEach(ho => {
        if (ho.check_status === '已作廢') return;
        const shift = normalizeKeyShiftType(ho.shift_type);
        const effTime = getEffectiveShiftTime(ho);
        const dateKey = (effTime || formatKeyTaipeiNow()).substring(0, 10);

        if (ho.check_status === '已完成') {
            if (shift === '開門班') {
                latestOpenByDate.set(dateKey, {
                    pharmacist: getEffectivePharmacistName(ho, 'open'),
                    time: effTime,
                    sourceId: ho.id
                });
            } else if (shift === '關門班') {
                latestCloseByDate.set(dateKey, {
                    pharmacist: getEffectivePharmacistName(ho, 'close'),
                    time: effTime,
                    sourceId: ho.id
                });
            }
        }
    });

    const allDates = new Set([
        ...byDateMap.keys(),
        ...latestOpenByDate.keys(),
        ...latestCloseByDate.keys(),
        formatKeyTaipeiNow().substring(0, 10)
    ]);

    allDates.forEach(dateStr => {
        const existing = byDateMap.get(dateStr) || {
            id: `KH_${station}_${dateStr}`,
            date: dateStr,
            station,
            open_pharmacist: '',
            open_time: '',
            close_pharmacist: '',
            close_time: '',
            custodian_pharmacist: '',
            custodian_emp_id: '',
            custodian_time: '',
            custodian_done: false,
            updated_at: '',
            updated_by: ''
        };

        const openInfo = latestOpenByDate.get(dateStr);
        const closeInfo = latestCloseByDate.get(dateStr);

        existing.open_pharmacist = openInfo ? openInfo.pharmacist : '';
        existing.open_time = openInfo ? openInfo.time : '';
        existing.close_pharmacist = closeInfo ? closeInfo.pharmacist : '';
        existing.close_time = closeInfo ? closeInfo.time : '';

        byDateMap.set(dateStr, existing);
    });

    const merged = Array.from(byDateMap.values())
        .filter(r => r.open_pharmacist || r.close_pharmacist || r.custodian_done || r.date === formatKeyTaipeiNow().substring(0, 10))
        .sort((a, b) => b.date.localeCompare(a.date));

    window.keyHandoverList = merged;
    saveLocalKeyHandovers(station, merged);
    renderKeyHandoverTable();
    window.evaluateKeyLockForStation?.(station);
    return merged;
};

/**
 * 判斷門診／住院是否因「已完成保管鑰匙」且「尚未完成後續開門班」而鎖定調劑／退藥
 */
window.evaluateKeyLockForStation = function(stationOverride) {
    const station = (stationOverride || getKeyStationName() || '').trim();
    if (!isKeyHandoverStation(station)) {
        window.keyCustodyLocked = false;
        return false;
    }

    const list = window.keyHandoverList && window.keyHandoverList.length
        ? window.keyHandoverList
        : loadLocalKeyHandovers(station);

    const latest = list[0] || null;
    if (!latest || !latest.custodian_done) {
        window.keyCustodyLocked = false;
        return false;
    }

    // 若保管鑰匙後已完成「開門班」（且開門班時間晚於或等於保管鑰匙時間），則解除鑰匙鎖定
    const hasOpenAfterCustody = Boolean(
        latest.open_pharmacist &&
        latest.open_time &&
        (!latest.custodian_time || latest.open_time >= latest.custodian_time)
    );

    window.keyCustodyLocked = !hasOpenAfterCustody;
    return window.keyCustodyLocked;
};

async function pickPharmacistWithPasswordForKey(titleText) {
    let selectedUser = window.currentUser?.empId
        ? { user_id: window.currentUser.empId, name: window.currentUser.name || '' }
        : null;

    const ask = await Swal.fire({
        title: titleText,
        html: `
            <div class="text-start small">
                <label class="form-label fw-bold mb-1">保管鑰匙藥師（輸入員編或姓名篩選）：</label>
                <div class="position-relative mb-2">
                    <input type="text" id="swalKeyOpInput" class="form-control form-control-sm" autocomplete="off"
                        value="${selectedUser ? API.escapeHtml(`${selectedUser.name} (${selectedUser.user_id})`) : ''}"
                        placeholder="輸入員編或姓名...">
                    <div id="swalKeyOpDropdown" class="list-group position-absolute w-100 shadow" style="z-index: 2050; max-height: 160px; overflow-y: auto;"></div>
                </div>
                <div class="text-primary fw-bold mb-2" id="swalKeyOpSelected">
                    ${selectedUser ? `已選：${API.escapeHtml(selectedUser.name)} (${API.escapeHtml(selectedUser.user_id)})` : '尚未選擇藥師'}
                </div>
                <label for="swalKeyPwdInput" class="form-label fw-bold mb-1">藥師密碼：</label>
                <input type="password" id="swalKeyPwdInput" class="form-control form-control-sm" placeholder="請輸入該藥師登入密碼">
            </div>
        `,
        showCancelButton: true,
        confirmButtonText: '確認驗證',
        cancelButtonText: '取消',
        confirmButtonColor: '#dc3545',
        didOpen: () => {
            const inputEl = document.getElementById('swalKeyOpInput');
            const dropEl = document.getElementById('swalKeyOpDropdown');
            const selEl = document.getElementById('swalKeyOpSelected');
            if (!inputEl || !dropEl) return;

            inputEl.addEventListener('input', (e) => {
                const kw = (e.target.value || '').trim().toUpperCase();
                selectedUser = null;
                if (selEl) selEl.textContent = '請從下拉清單選擇藥師';
                dropEl.innerHTML = '';
                if (!kw) return;

                const matches = (window.realUserDB || []).filter(u =>
                    (u.user_id || '').toUpperCase().includes(kw) ||
                    (u.name || '').toUpperCase().includes(kw)
                ).slice(0, 12);

                matches.forEach(u => {
                    const btn = document.createElement('button');
                    btn.type = 'button';
                    btn.className = 'list-group-item list-group-item-action small py-1';
                    btn.textContent = `${u.name} (${u.user_id})`;
                    btn.addEventListener('click', () => {
                        selectedUser = { user_id: u.user_id, name: u.name };
                        inputEl.value = `${u.name} (${u.user_id})`;
                        if (selEl) selEl.textContent = `已選：${u.name} (${u.user_id})`;
                        dropEl.innerHTML = '';
                        document.getElementById('swalKeyPwdInput')?.focus();
                    });
                    dropEl.appendChild(btn);
                });
            });
        },
        preConfirm: () => {
            const rawInput = (document.getElementById('swalKeyOpInput')?.value || '').trim();
            if (!selectedUser && rawInput) {
                const m = rawInput.match(/\(([^)]+)\)$/);
                const idCandidate = (m ? m[1] : rawInput).trim().toUpperCase();
                const found = (window.realUserDB || []).find(
                    u => (u.user_id || '').trim().toUpperCase() === idCandidate ||
                         (u.name || '').trim().toUpperCase() === rawInput.toUpperCase()
                );
                if (found) selectedUser = { user_id: found.user_id, name: found.name };
            }

            const pwd = (document.getElementById('swalKeyPwdInput')?.value || '').trim();
            if (!selectedUser || !selectedUser.user_id) {
                Swal.showValidationMessage('請先選擇保管鑰匙藥師');
                return false;
            }
            if (!pwd) {
                Swal.showValidationMessage('請輸入藥師密碼');
                return false;
            }
            return {
                empId: selectedUser.user_id,
                name: selectedUser.name,
                password: pwd
            };
        }
    });

    if (!ask.isConfirmed || !ask.value) return null;

    try {
        await API.post("login", {
            userId: ask.value.empId,
            password: ask.value.password
        });
        return ask.value;
    } catch (err) {
        await Swal.fire('密碼驗證失敗', err.message || '藥師密碼不正確', 'error');
        return null;
    }
}

window.completeOrUpdateKeyCustody = async function(recordId, isUpdate = false) {
    const station = getKeyStationName();
    if (!isKeyHandoverStation(station)) {
        await Swal.fire('不需交接鑰匙', '僅門診藥局與住院藥局需執行管藥鑰匙交接', 'info');
        return;
    }

    const list = window.keyHandoverList || loadLocalKeyHandovers(station);
    const idx = list.findIndex(r => String(r.id) === String(recordId));
    if (idx < 0) return;

    const isLatest = idx === 0;
    if (isUpdate && !isLatest) {
        await Swal.fire('無法更新', '僅最新一筆鑰匙交接紀錄可更新保管藥師與時間', 'warning');
        return;
    }

    const verified = await pickPharmacistWithPasswordForKey(
        isUpdate ? '更新保管鑰匙藥師與時間' : '交接鑰匙確認驗證'
    );
    if (!verified) return;

    const nowTp = formatKeyTaipeiNow();
    list[idx] = {
        ...list[idx],
        custodian_pharmacist: verified.name,
        custodian_emp_id: verified.empId,
        custodian_time: nowTp,
        custodian_done: true,
        updated_at: nowTp,
        updated_by: verified.name
    };

    window.keyHandoverList = list;
    saveLocalKeyHandovers(station, list);
    renderKeyHandoverTable();
    window.evaluateKeyLockForStation?.(station);
    window.syncCtrlWorkLockUI?.();

    await Swal.fire({
        icon: 'success',
        title: isUpdate ? '已更新保管鑰匙藥師與時間' : '已完成保管鑰匙交接',
        html: `保管藥師：<strong>${API.escapeHtml(verified.name)}</strong><br>時間（台灣時間）：<strong>${API.escapeHtml(nowTp)}</strong><br>本站在完成開門班前，調劑與退藥作業將處於鎖定狀態。`,
        timer: 1800,
        showConfirmButton: false
    });
};

function renderKeyHandoverTable() {
    const tbody = document.getElementById('keyHandoverTableBody');
    const statusText = document.getElementById('keyHandoverStatusText');
    const badge = document.getElementById('keyHandoverStationBadge');
    const station = getKeyStationName();

    if (badge) badge.innerText = station ? `📍 ${station}` : '';

    if (!isKeyHandoverStation(station)) {
        if (statusText) {
            statusText.innerText = `目前站別（${station || '未指定'}）不需執行管藥鑰匙交接，維持現有作業方式。`;
        }
        if (tbody) {
            tbody.innerHTML = '<tr><td colspan="10" class="text-muted py-4">急診與調配藥局無需交接鑰匙</td></tr>';
        }
        return;
    }

    const isLocked = window.evaluateKeyLockForStation(station);
    if (statusText) {
        statusText.innerText = isLocked
            ? `🔒 ${station} 目前已完成保管鑰匙，調劑作業已鎖定／退藥作業已鎖定（需完成開門班作業才啟用）`
            : `🟢 ${station} 目前未受保管鑰匙鎖定（可依班別執行交接鑰匙或開門班作業）`;
    }

    if (!tbody) return;
    const rows = window.keyHandoverList || [];
    if (!rows.length) {
        tbody.innerHTML = '<tr><td colspan="10" class="text-muted py-4">尚無管藥鑰匙交接紀錄</td></tr>';
        return;
    }

    tbody.innerHTML = rows.map((row, idx) => {
        const isLatest = idx === 0;
        const hasOpenAfterCustody = Boolean(
            row.open_pharmacist &&
            row.open_time &&
            (!row.custodian_time || row.open_time >= row.custodian_time)
        );

        let stateBadge = '<span class="badge bg-warning text-dark">待保管</span>';
        if (row.custodian_done && !hasOpenAfterCustody) {
            stateBadge = '<span class="badge bg-danger">已保管（調劑／退藥鎖定中）</span>';
        } else if (hasOpenAfterCustody) {
            stateBadge = '<span class="badge bg-success">已開門啟用</span>';
        }

        let actionHtml = '';
        if (!row.custodian_done) {
            actionHtml = `<button type="button" class="btn btn-sm btn-danger fw-bold" onclick="completeOrUpdateKeyCustody('${API.escapeHtml(row.id)}', false)">交接鑰匙</button>`;
        } else if (isLatest) {
            actionHtml = `<button type="button" class="btn btn-sm btn-outline-primary fw-bold" onclick="completeOrUpdateKeyCustody('${API.escapeHtml(row.id)}', true)">更新保管藥師與時間</button>`;
        } else {
            actionHtml = '<span class="text-muted small">-</span>';
        }

        return `
            <tr>
                <td class="font-monospace small">${API.escapeHtml(row.date || '-')}</td>
                <td class="fw-bold">${API.escapeHtml(row.station || station)}</td>
                <td>${API.escapeHtml(row.open_pharmacist || '-')}</td>
                <td class="font-monospace small">${API.escapeHtml(row.open_time || '-')}</td>
                <td>${API.escapeHtml(row.close_pharmacist || '-')}</td>
                <td class="font-monospace small">${API.escapeHtml(row.close_time || '-')}</td>
                <td class="fw-bold text-primary">${API.escapeHtml(row.custodian_pharmacist || '-')}</td>
                <td class="font-monospace small">${API.escapeHtml(row.custodian_time || '-')}</td>
                <td>${stateBadge}</td>
                <td>${actionHtml}</td>
            </tr>
        `;
    }).join('');
}

window.initCtrlKeyHandoverSection = function() {
    const station = getKeyStationName();
    window.syncKeyHandoverWithHandoverList(station, window.handoverList || []);
    renderKeyHandoverTable();
};

window.switchTab = function(tabName) {
    if (tabName === 'sap-summary' && !window.currentUser?.canManageSap) {
        tabName = 'transfer';
    }
    if ((tabName === 'ctrl-list-setup' || tabName === 'unit-setup') && !window.currentUser?.isAdmin) {
        tabName = 'transfer';
    }

    document.querySelectorAll('#mainTabs .nav-link').forEach(t => t.classList.remove('active'));
    document.querySelector(`#mainTabs .nav-link[data-tab="${tabName}"]`)?.classList.add('active');

    document.querySelectorAll('.content-area > div[id^="content-"]').forEach(div => div.classList.add('hidden'));
    document.getElementById(`content-${tabName}`)?.classList.remove('hidden');

    if (tabName === 'ctrl-drug' || tabName === 'ctrl-return') {
        const station = (window.currentUser?.station || document.getElementById('stationSelect')?.value || '').trim();
        const isKeyLocked = typeof window.evaluateKeyLockForStation === 'function'
            ? window.evaluateKeyLockForStation(station)
            : false;
        const isLocked = isKeyLocked || (window.ctrlSystemStatus !== 'OPEN');

        ['1', '2'].forEach(n => {
            const lock = document.getElementById(`ctrlSystemLockOverlay${n}`);
            const msg = document.getElementById(`ctrlLockMessage${n}`);
            if (lock) lock.classList.toggle('hidden', !isLocked);
            if (msg) {
                if (isKeyLocked) {
                    msg.innerText = "🔒 已完成保管鑰匙交接：調劑作業已鎖定／退藥作業已鎖定，需完成開門班作業才可啟用。";
                } else if (window.ctrlSystemStatus === 'LOCKED_POST') {
                    msg.innerText = "⛔ 今日「關門班」已完成，需先執行「開門班」始可作業。";
                } else {
                    msg.innerText = "⚠️ 目前為關台狀態，請先執行「開門班」。";
                }
            }
        });
    }

    if (tabName === 'ctrl-handover' || tabName === 'ctrl-handover-history') {
        window.fetchHandoverHistoryFromDB?.();
    }
    if (tabName === 'ctrl-key-handover') {
        window.initCtrlKeyHandoverSection?.();
    }
    if (tabName === 'ctrl-history') {
        window.fetchCtrlHistoryFromDB?.();
    }
    if (tabName === 'sap-summary') {
        window.initSapSummaryView?.();
    }
    if (tabName === 'export-summary') {
        window.initExportSummaryView?.();
    }
};
