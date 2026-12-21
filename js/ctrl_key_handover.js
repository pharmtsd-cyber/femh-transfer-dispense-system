// js/ctrl_key_handover.js
window.keyHandoverOpdList = [];
window.keyHandoverIpdList = [];

const KEY_TARGET_STATIONS = ['門診藥局', '住院藥局'];
let isKeyCustodySubmitting = false;
let isKeySyncing = false;

function escapeJsSingleQuote(val) {
    return String(val ?? '')
        .replace(/\\/g, '\\\\')
        .replace(/'/g, "\\'");
}

function isEmergencyStation(stationName) {
    return (stationName || '').trim() === '急診藥局';
}

function getCurrentKeyStation() {
    return (window.currentUser?.station || document.getElementById('stationSelect')?.value || '').trim();
}

function getTaipeiNowStr() {
    if (typeof nowTaipeiStr === 'function') return nowTaipeiStr();
    return new Date(Date.now() + 8 * 3600 * 1000)
        .toISOString()
        .replace('T', ' ')
        .substring(0, 19);
}

function getTaipeiDateStr(offsetDays = 0) {
    const ms = Date.now() + 8 * 3600 * 1000 - offsetDays * 86400 * 1000;
    return new Date(ms).toISOString().substring(0, 10);
}

function normalizeTaipeiTime(raw) {
    if (!raw) return '';
    if (typeof toTaipeiTimeStr === 'function') return toTaipeiTimeStr(raw);
    const str = String(raw).trim();
    const m = str.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})/);
    return m ? `${m[1]} ${m[2]}` : str;
}

function classifyShift(rawShift) {
    const s = (rawShift || '').trim();
    if (s === '開門班' || s === '開台交接') return 'OPEN';
    if (s === '關門班' || s === '當日結算交接') return 'CLOSE';
    if (s === '交接班' || s === '換班交接') return 'MID';
    return '';
}

function getShiftPharmacist(rec) {
    if (!rec) return '';
    return (rec.receiver_name || rec.handover_name || rec.handover_emp_id || '').trim();
}

function getShiftTime(rec) {
    if (!rec) return '';
    return normalizeTaipeiTime(rec.completed_at || rec.locked_end || rec.updated_at || rec.created_at || '');
}

/**
 * 依「開門班 <= 關門班 <= 保管鑰匙時間」清洗單列時間序，避免跨日或前週期關門班錯置
 */
function sanitizeKeyRowChronology(row) {
    const openTime = row.open_time ? normalizeTaipeiTime(row.open_time) : '';
    let openPharmacist = openTime ? (row.open_pharmacist || '') : '';

    let closeTime = row.close_time ? normalizeTaipeiTime(row.close_time) : '';
    let closePharmacist = closeTime ? (row.close_pharmacist || '') : '';

    // 關門班時間必須晚於或等於開門班時間；若早於開門班，視為前輪關門班不歸入此開門班週期
    if (closeTime && openTime && closeTime < openTime) {
        closeTime = '';
        closePharmacist = '';
    }

    let custodianDone = Boolean(row.custodian_done);
    let custodianTime = row.custodian_time ? normalizeTaipeiTime(row.custodian_time) : '';
    let custodianPharmacist = custodianDone ? (row.custodian_pharmacist || '') : '';
    let custodianEmpId = custodianDone ? (row.custodian_emp_id || '') : '';

    // 保管鑰匙時間必須 >= 關門班時間（若有），且 >= 開門班時間（若有）
    const minCustodianTime = closeTime || openTime || '';
    if (custodianDone && custodianTime && minCustodianTime && custodianTime < minCustodianTime) {
        custodianDone = false;
        custodianTime = '';
        custodianPharmacist = '';
        custodianEmpId = '';
    }

    return {
        ...row,
        open_pharmacist: openPharmacist,
        open_time: openTime,
        close_pharmacist: closePharmacist,
        close_time: closeTime,
        custodian_pharmacist: custodianPharmacist,
        custodian_emp_id: custodianEmpId,
        custodian_time: custodianTime,
        custodian_done: custodianDone
    };
}

async function fetchDbKeyHandovers(startDate, endDate) {
    if (typeof API === 'undefined' || !API.get) return [];
    try {
        const rows = await API.get("getKeyHandovers", {
            station: "門診藥局,住院藥局",
            startDate: startDate || "",
            endDate: endDate || ""
        });
        return Array.isArray(rows) ? rows : [];
    } catch (_) {
        return [];
    }
}

function buildStationKeyRowsFromHandovers(station, handoverList, dbStationRows = []) {
    const dbByDate = new Map();
    const dbById = new Map();

    (dbStationRows || []).forEach(dbRow => {
        if (!dbRow || !dbRow.date) return;
        const isCustodianDone = Boolean(Number(dbRow.custodian_done) === 1 || dbRow.custodian_done === true);
        const norm = {
            id: dbRow.id || `KH_${station}_${dbRow.date}`,
            date: dbRow.date,
            station,
            open_pharmacist: dbRow.open_pharmacist || '',
            open_time: dbRow.open_time ? normalizeTaipeiTime(dbRow.open_time) : '',
            close_pharmacist: dbRow.close_pharmacist || '',
            close_time: dbRow.close_time ? normalizeTaipeiTime(dbRow.close_time) : '',
            custodian_pharmacist: isCustodianDone ? (dbRow.custodian_pharmacist || '') : '',
            custodian_emp_id: isCustodianDone ? (dbRow.custodian_emp_id || '') : '',
            custodian_time: isCustodianDone && dbRow.custodian_time ? normalizeTaipeiTime(dbRow.custodian_time) : '',
            custodian_done: isCustodianDone,
            pickup_pharmacist: dbRow.pickup_pharmacist || '',
            pickup_emp_id: dbRow.pickup_emp_id || '',
            pickup_time: dbRow.pickup_time ? normalizeTaipeiTime(dbRow.pickup_time) : ''
        };
        dbByDate.set(dbRow.date, norm);
        dbById.set(String(norm.id), norm);
    });

    const completedAsc = [...(handoverList || [])]
        .filter(ho => ho && ho.check_status === '已完成')
        .sort((a, b) => getShiftTime(a).localeCompare(getShiftTime(b)));

    const openEvents = [];
    const closeEvents = [];

    completedAsc.forEach(ho => {
        const kind = classifyShift(ho.shift_type);
        const effTime = getShiftTime(ho);
        if (!effTime) return;

        if (kind === 'OPEN') {
            openEvents.push({
                pharmacist: getShiftPharmacist(ho),
                empId: String(ho.receiver_emp_id || ho.handover_emp_id || '').trim(),
                time: effTime,
                date: effTime.substring(0, 10)
            });
        } else if (kind === 'CLOSE') {
            closeEvents.push({
                pharmacist: getShiftPharmacist(ho),
                time: effTime,
                date: effTime.substring(0, 10)
            });
        }
    });

    const builtRows = [];
    const usedCloseTimes = new Set();

    // 以每一筆「開門班」為週期起點，尋找 >= open.time 且早於下一筆開門班的關門班
    for (let i = 0; i < openEvents.length; i++) {
        const openEv = openEvents[i];
        const nextOpenTime = openEvents[i + 1]?.time || '';

        const matchedClose = closeEvents.find(c =>
            c.time >= openEv.time && (!nextOpenTime || c.time < nextOpenTime)
        );
        if (matchedClose) {
            usedCloseTimes.add(matchedClose.time);
        }

        const dateKey = openEv.date;
        const dbMatch = dbByDate.get(dateKey);

        const baseRow = {
            id: dbMatch?.id || `KH_${station}_${dateKey}`,
            date: dateKey,
            station,
            open_pharmacist: openEv.pharmacist,
            open_time: openEv.time,
            close_pharmacist: matchedClose ? matchedClose.pharmacist : '',
            close_time: matchedClose ? matchedClose.time : '',
            custodian_pharmacist: dbMatch?.custodian_pharmacist || '',
            custodian_emp_id: dbMatch?.custodian_emp_id || '',
            custodian_time: dbMatch?.custodian_time || '',
            custodian_done: Boolean(dbMatch?.custodian_done),
            pickup_pharmacist: dbMatch?.pickup_pharmacist || openEv.pharmacist,
            pickup_emp_id: dbMatch?.pickup_emp_id || openEv.empId || '',
            pickup_time: dbMatch?.pickup_time || openEv.time
        };

        builtRows.push(sanitizeKeyRowChronology(baseRow));
    }

    // 若有尚未被任何開門班包入的關門班（例如尚未有開門班的獨立紀錄），以獨立列呈現，不塞入其他開門班
    closeEvents.forEach(c => {
        if (usedCloseTimes.has(c.time)) return;
        const alreadyHasDate = builtRows.some(r => r.date === c.date);
        if (alreadyHasDate) return;

        const dbMatch = dbByDate.get(c.date);
        const soloCloseRow = {
            id: dbMatch?.id || `KH_${station}_${c.date}`,
            date: c.date,
            station,
            open_pharmacist: '',
            open_time: '',
            close_pharmacist: c.pharmacist,
            close_time: c.time,
            custodian_pharmacist: dbMatch?.custodian_pharmacist || '',
            custodian_emp_id: dbMatch?.custodian_emp_id || '',
            custodian_time: dbMatch?.custodian_time || '',
            custodian_done: Boolean(dbMatch?.custodian_done),
            pickup_pharmacist: dbMatch?.pickup_pharmacist || '',
            pickup_emp_id: dbMatch?.pickup_emp_id || '',
            pickup_time: dbMatch?.pickup_time || ''
        };
        builtRows.push(sanitizeKeyRowChronology(soloCloseRow));
    });

    // 補齊僅存在於 D1 但不在上述交接紀錄中的日期列（同樣做時間序清洗）
    dbByDate.forEach((dbRow, dateKey) => {
        if (!builtRows.some(r => r.date === dateKey)) {
            builtRows.push(sanitizeKeyRowChronology(dbRow));
        }
    });

    return builtRows.sort((a, b) => {
        const ta = a.open_time || a.close_time || `${a.date} 00:00:00`;
        const tb = b.open_time || b.close_time || `${b.date} 00:00:00`;
        return tb.localeCompare(ta);
    });
}

async function persistShiftsToDB(station, row) {
    if (typeof API === 'undefined' || !API.post || !row || !row.date) return;
    const cleanRow = sanitizeKeyRowChronology(row);
    try {
        await API.post("syncKeyHandoverShifts", {
            station,
            date: cleanRow.date,
            open_pharmacist: cleanRow.open_pharmacist || "",
            open_time: cleanRow.open_time || "",
            close_pharmacist: cleanRow.close_pharmacist || "",
            close_time: cleanRow.close_time || "",
            updated_at: getTaipeiNowStr(),
            updated_by: window.currentUser?.name || ""
        });
    } catch (_) {
        // ignore network errors during background sync
    }
}

window.recordKeyPickupFromOpenShift = async function({ station, date, pickupPharmacist, pickupEmpId, pickupTime }) {
    if (!KEY_TARGET_STATIONS.includes(station) || typeof API === 'undefined' || !API.post) return;
    const cleanDate = String(date || getTaipeiDateStr(0)).trim().substring(0, 10);
    const cleanTime = normalizeTaipeiTime(pickupTime || getTaipeiNowStr());
    try {
        await API.post("recordKeyPickupFromOpenShift", {
            station,
            date: cleanDate,
            pickup_pharmacist: pickupPharmacist || "",
            pickup_emp_id: pickupEmpId || "",
            pickup_time: cleanTime,
            updated_by: pickupPharmacist || pickupEmpId || ""
        });
        await window.syncKeyHandoverWithHandoverList(station, window.handoverList);
    } catch (err) {
        console.warn("寫入取走鑰匙紀錄失敗:", err);
    }
};

window.syncKeyHandoverWithHandoverList = async function(stationOverride, handoverListOverride) {
    if (isKeySyncing) return;
    const currentStation = getCurrentKeyStation();
    const sourceStation = (stationOverride || currentStation || '').trim();
    const list = Array.isArray(handoverListOverride) ? handoverListOverride : null;

    const startDate = document.getElementById('keyHandoverStartDate')?.value || "";
    const endDate = document.getElementById('keyHandoverEndDate')?.value || "";
    if (startDate && endDate && endDate < startDate) {
        await Swal.fire('日期區間錯誤', '結束日期不可早於開始日期', 'warning');
        return;
    }

    isKeySyncing = true;
    try {
        const dbAll = await fetchDbKeyHandovers(startDate, endDate);
        const dbOpd = dbAll.filter(r => r.station === '門診藥局');
        const dbIpd = dbAll.filter(r => r.station === '住院藥局');

        if (KEY_TARGET_STATIONS.includes(sourceStation)) {
            const targetList = list || window.handoverList || [];
            const dbRows = sourceStation === '門診藥局' ? dbOpd : dbIpd;
            const merged = buildStationKeyRowsFromHandovers(sourceStation, targetList, dbRows);
            if (sourceStation === '門診藥局') window.keyHandoverOpdList = merged;
            if (sourceStation === '住院藥局') window.keyHandoverIpdList = merged;
            if (merged[0]) await persistShiftsToDB(sourceStation, merged[0]);
        } else if (isEmergencyStation(currentStation) && typeof API !== 'undefined') {
            try {
                const [opdHandovers, ipdHandovers] = await Promise.all([
                    API.get("getHandovers", { station: "門診藥局" }).catch(() => []),
                    API.get("getHandovers", { station: "住院藥局" }).catch(() => [])
                ]);

                window.keyHandoverOpdList = buildStationKeyRowsFromHandovers('門診藥局', opdHandovers || [], dbOpd);
                window.keyHandoverIpdList = buildStationKeyRowsFromHandovers('住院藥局', ipdHandovers || [], dbIpd);
            } catch (_) {
                window.keyHandoverOpdList = buildStationKeyRowsFromHandovers('門診藥局', [], dbOpd);
                window.keyHandoverIpdList = buildStationKeyRowsFromHandovers('住院藥局', [], dbIpd);
            }
        } else {
            window.keyHandoverOpdList = buildStationKeyRowsFromHandovers('門診藥局', [], dbOpd);
            window.keyHandoverIpdList = buildStationKeyRowsFromHandovers('住院藥局', [], dbIpd);
        }

        window.evaluateKeyLockForStation?.(currentStation);
        renderKeyHandoverSections();
    } finally {
        isKeySyncing = false;
    }
};

window.evaluateKeyLockForStation = function(stationOverride) {
    const station = (stationOverride || getCurrentKeyStation() || '').trim();
    if (!KEY_TARGET_STATIONS.includes(station)) {
        window.keyCustodyLocked = false;
        return false;
    }

    const list = station === '門診藥局'
        ? (window.keyHandoverOpdList || [])
        : (window.keyHandoverIpdList || []);

    const latestCustody = list.find(r => r && r.custodian_done);
    if (!latestCustody) {
        window.keyCustodyLocked = false;
        return false;
    }

    const hasOpenOrPickupAfterCustody = list.some(r => {
        if (!r) return false;
        const openOk = Boolean(r.open_pharmacist && r.open_time && (!latestCustody.custodian_time || r.open_time >= latestCustody.custodian_time));
        const pickupOk = Boolean(r.pickup_pharmacist && r.pickup_time && (!latestCustody.custodian_time || r.pickup_time >= latestCustody.custodian_time));
        return openOk || pickupOk;
    });

    window.keyCustodyLocked = !hasOpenOrPickupAfterCustody;
    return window.keyCustodyLocked;
};

function getLoggedInPharmacistForKey() {
    const empId = (window.currentUser?.empId || '').trim();
    const name = (window.currentUser?.name || '').trim();
    if (!empId || !name) return null;
    return { empId, name };
}

window.handleKeyCustodyAction = async function(targetStation, recordId, isUpdate = false) {
    if (isKeyCustodySubmitting) return;
    if (!isEmergencyStation(getCurrentKeyStation())) {
        await Swal.fire('權限不足', '僅急診藥局可執行管藥鑰匙交接', 'warning');
        return;
    }
    if (!KEY_TARGET_STATIONS.includes(targetStation)) return;

    const currentUser = getLoggedInPharmacistForKey();
    if (!currentUser) {
        await Swal.fire('尚未登入', '找不到目前登入藥師資訊', 'warning');
        return;
    }

    const list = targetStation === '門診藥局'
        ? (window.keyHandoverOpdList || [])
        : (window.keyHandoverIpdList || []);
    const idx = list.findIndex(r => String(r.id) === String(recordId));
    if (idx < 0) return;

    const rawRow = list[idx];
    const row = sanitizeKeyRowChronology(rawRow);
    if (!isUpdate && !row.close_time) {
        await Swal.fire('尚未有關門班時間', '必須先完成關門班並產生關門班時間，才可點選交接鑰匙', 'warning');
        return;
    }

    const isLatest = idx === 0;
    if (isUpdate && !isLatest) {
        await Swal.fire('無法更新', '僅最新一筆資料可更新保管藥師與時間', 'warning');
        return;
    }

    const nowTp = getTaipeiNowStr();
    const minAllowedCustody = row.close_time || row.open_time || '';
    if (minAllowedCustody && nowTp < minAllowedCustody) {
        await Swal.fire('時間序異常', '目前時間早於關門班／開門班時間，無法寫入保管鑰匙時間', 'warning');
        return;
    }

    isKeyCustodySubmitting = true;
    Swal.fire({
        title: isUpdate ? '更新保管鑰匙中...' : '交接鑰匙寫入中...',
        allowOutsideClick: false,
        allowEscapeKey: false,
        didOpen: () => Swal.showLoading()
    });

    try {
        if (typeof API !== 'undefined' && API.post) {
            await API.post("saveKeyCustody", {
                id: row.id,
                station: targetStation,
                date: row.date,
                custodian_pharmacist: currentUser.name,
                custodian_emp_id: currentUser.empId,
                custodian_time: nowTp,
                updated_at: nowTp,
                updated_by: currentUser.name
            });
        }

        await window.syncKeyHandoverWithHandoverList(null, null);
        window.syncCtrlWorkLockUI?.();

        await Swal.fire({
            icon: 'success',
            title: isUpdate ? '已更新保管鑰匙藥師與時間' : '已完成交接鑰匙',
            html: `單位：<strong>${API.escapeHtml(targetStation)}</strong><br>保管藥師：<strong>${API.escapeHtml(currentUser.name)}</strong><br>時間：<strong>${API.escapeHtml(nowTp)}</strong>`,
            timer: 1500,
            showConfirmButton: false
        });
    } catch (err) {
        await Swal.fire('寫入失敗', err.message || '無法寫入保管鑰匙紀錄', 'error');
    } finally {
        isKeyCustodySubmitting = false;
    }
};

function buildStationRowsHtml(stationName, rows, startDate, endDate) {
    const filtered = (rows || [])
        .map(r => sanitizeKeyRowChronology(r))
        .filter(r => {
            if (!r || !r.date) return false;
            if (startDate && r.date < startDate) return false;
            if (endDate && r.date > endDate) return false;
            return true;
        });

    if (!filtered.length) {
        return '<tr><td colspan="9" class="text-muted py-3">查無交接鑰匙紀錄</td></tr>';
    }

    const safeStationJs = escapeJsSingleQuote(stationName);

    return filtered.map((row) => {
        const isLatestOverall = Boolean(rows[0] && String(rows[0].id) === String(row.id));
        const hasOpenOrPickupAfterCustody = Boolean(
            (row.open_pharmacist && row.open_time && (!row.custodian_time || row.open_time >= row.custodian_time)) ||
            (row.pickup_pharmacist && row.pickup_time && (!row.custodian_time || row.pickup_time >= row.custodian_time))
        );

        let statusBadge = '<span class="badge bg-warning text-dark">待保管</span>';
        if (row.custodian_done && !hasOpenOrPickupAfterCustody) {
            statusBadge = '<span class="badge bg-danger">已保管（調劑／退藥已鎖定）</span>';
        } else if (hasOpenOrPickupAfterCustody) {
            statusBadge = '<span class="badge bg-success">已取走鑰匙／開門啟用</span>';
        }

        const safeIdJs = escapeJsSingleQuote(row.id);
        let actionBtn = '';
        if (!row.custodian_done) {
            if (row.close_time) {
                actionBtn = `<button type="button" class="btn btn-sm btn-danger fw-bold" onclick="handleKeyCustodyAction('${safeStationJs}', '${safeIdJs}', false)">交接鑰匙</button>`;
            } else {
                actionBtn = `<button type="button" class="btn btn-sm btn-secondary fw-bold" disabled title="需先有關門班時間">待關門班</button>`;
            }
        } else if (isLatestOverall) {
            actionBtn = `<button type="button" class="btn btn-sm btn-outline-primary fw-bold" onclick="handleKeyCustodyAction('${safeStationJs}', '${safeIdJs}', true)">更新保管藥師與時間</button>`;
        } else {
            actionBtn = '<span class="text-muted small">-</span>';
        }

        return `
            <tr>
                <td class="font-monospace small">${API.escapeHtml(row.date)}</td>
                <td>${API.escapeHtml(row.open_pharmacist || '-')}</td>
                <td class="font-monospace small">${API.escapeHtml(row.open_time || '-')}</td>
                <td>${API.escapeHtml(row.close_pharmacist || '-')}</td>
                <td class="font-monospace small">${API.escapeHtml(row.close_time || '-')}</td>
                <td class="fw-bold text-primary">${API.escapeHtml(row.custodian_pharmacist || '-')}</td>
                <td class="font-monospace small">${API.escapeHtml(row.custodian_time || '-')}</td>
                <td>${statusBadge}</td>
                <td>${actionBtn}</td>
            </tr>
        `;
    }).join('');
}

function renderKeyHandoverSections() {
    const station = getCurrentKeyStation();
    const badge = document.getElementById('keyHandoverStationBadge');
    if (badge) badge.innerText = station ? `📍 ${station}` : '';

    const startDate = document.getElementById('keyHandoverStartDate')?.value || getTaipeiDateStr(1);
    const endDate = document.getElementById('keyHandoverEndDate')?.value || getTaipeiDateStr(0);

    const opdBody = document.getElementById('keyHandoverOpdBody');
    const ipdBody = document.getElementById('keyHandoverIpdBody');

    if (opdBody) {
        opdBody.innerHTML = buildStationRowsHtml('門診藥局', window.keyHandoverOpdList || [], startDate, endDate);
    }
    if (ipdBody) {
        ipdBody.innerHTML = buildStationRowsHtml('住院藥局', window.keyHandoverIpdList || [], startDate, endDate);
    }
}

function bindKeyHandoverFilterEvents() {
    const searchBtn = document.getElementById('searchKeyHandoverBtn');
    if (searchBtn && searchBtn.dataset.bound !== '1') {
        searchBtn.dataset.bound = '1';
        searchBtn.addEventListener('click', () => window.syncKeyHandoverWithHandoverList(null, null));
    }

    const todayBtn = document.getElementById('resetKeyHandoverTodayBtn');
    if (todayBtn && todayBtn.dataset.bound !== '1') {
        todayBtn.dataset.bound = '1';
        todayBtn.addEventListener('click', () => {
            const today = getTaipeiDateStr(0);
            const yesterday = getTaipeiDateStr(1);
            const sEl = document.getElementById('keyHandoverStartDate');
            const eEl = document.getElementById('keyHandoverEndDate');
            if (sEl) sEl.value = yesterday;
            if (eEl) eEl.value = today;
            window.syncKeyHandoverWithHandoverList(null, null);
        });
    }
}

window.initCtrlKeyHandoverSection = async function() {
    bindKeyHandoverFilterEvents();

    const today = getTaipeiDateStr(0);
    const yesterday = getTaipeiDateStr(1);
    const sEl = document.getElementById('keyHandoverStartDate');
    const eEl = document.getElementById('keyHandoverEndDate');
    if (sEl && !sEl.value) sEl.value = yesterday;
    if (eEl && !eEl.value) eEl.value = today;

    await window.syncKeyHandoverWithHandoverList?.(getCurrentKeyStation(), null);
};
