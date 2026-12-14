// js/ctrl_amp_pre_sap.js
(function () {
    let ampDailyMap = new Map(); // key: `${dateStr}__${invUpper}`
    let ampNotesList = [];      // 該 PI 藥品的歷史註記清單
    let currentAmpReport = null;
    let isAmpLoading = false;

    function getTaipeiTodayStr() {
        return new Date(Date.now() + 8 * 3600 * 1000).toISOString().split('T')[0];
    }

    function toTaipeiTimeStr(raw) {
        if (!raw) return '';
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

    function parseDateToUtcMs(dateStr) {
        const m = String(dateStr || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (!m) return NaN;
        return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    }

    function formatUtcMsToDateStr(ms) {
        return new Date(ms).toISOString().split('T')[0];
    }

    function enumerateDates(startDate, endDate) {
        const sMs = parseDateToUtcMs(startDate);
        const eMs = parseDateToUtcMs(endDate);
        if (isNaN(sMs) || isNaN(eMs) || eMs < sMs) return [];
        const list = [];
        for (let cur = sMs; cur <= eMs; cur += 86400 * 1000) {
            list.push(formatUtcMsToDateStr(cur));
        }
        return list;
    }

    function compareDrugCode(a, b) {
        const codeA = String(a?.inv_code || '').trim().toUpperCase();
        const codeB = String(b?.inv_code || '').trim().toUpperCase();
        return codeA.localeCompare(codeB, undefined, { numeric: true, sensitivity: 'base' });
    }

    function getPiCtrlDrugs() {
        const source = Array.isArray(window.allCtrlDrugsDB) && window.allCtrlDrugsDB.length
            ? window.allCtrlDrugsDB
            : (Array.isArray(window.ctrlDrugDB) ? window.ctrlDrugDB : []);

        return source
            .filter(d => {
                if (!d) return false;
                const active = d.status === '可用' || d.status === '啟用' || d.status === undefined;
                const inv = String(d.inv_code || '').trim().toUpperCase();
                return active && inv.startsWith('PI');
            })
            .sort(compareDrugCode);
    }

    function classifyTxInOut(tx, station) {
        const cat = String(tx.record_category || '').trim();
        const rawQ = Number(tx.quantity || 0);
        const absQ = Math.abs(rawQ);
        if (cat === '調撥') {
            const outD = String(tx.out_dept || '').trim();
            const inD = String(tx.in_dept || '').trim();
            if (inD === station && outD !== station) return { inQty: absQ, outQty: 0 };
            if (outD === station && inD !== station) return { inQty: 0, outQty: absQ };
            return { inQty: 0, outQty: 0 };
        }
        if (cat === '調劑') {
            const isReturn = String(tx.action_type || '').includes('退藥') || rawQ > 0;
            return isReturn ? { inQty: absQ, outQty: 0 } : { inQty: 0, outQty: absQ };
        }
        return { inQty: 0, outQty: 0 };
    }

    function resolveOpeningBalanceBeforeDate(invUpper, targetDate, allHandovers) {
        const dayStartBoundary = `${targetDate} 00:00:00`;
        const priorCompleted = (allHandovers || [])
            .filter(h => {
                if (!h || String(h.check_status || '').trim() !== '已完成') return false;
                const eff = toTaipeiTimeStr(h.locked_end || h.completed_at || h.created_at || '');
                return eff && eff < dayStartBoundary;
            })
            .sort((a, b) => {
                const ta = toTaipeiTimeStr(a.locked_end || a.completed_at || a.created_at || '');
                const tb = toTaipeiTimeStr(b.locked_end || b.completed_at || b.created_at || '');
                return tb.localeCompare(ta);
            });

        if (priorCompleted.length > 0 && Array.isArray(priorCompleted[0].snapshot)) {
            const found = priorCompleted[0].snapshot.find(
                s => String(s.inv_code || '').trim().toUpperCase() === invUpper
            );
            if (found) {
                return Number(found.actual_qty ?? found.theoretical_qty ?? found.prev_balance ?? 0);
            }
        }
        return 0;
    }

    async function loadPersistedAmpData(station, startDate, endDate) {
        ampDailyMap = new Map();
        ampNotesList = [];

        const res = await API.get('getAmpPreSapRecords', {
            station,
            startDate,
            endDate
        });

        const dailyRows = Array.isArray(res?.daily) ? res.daily : [];
        const noteRows = Array.isArray(res?.notes) ? res.notes : [];

        dailyRows.forEach(item => {
            const d = String(item.work_date || '').trim().substring(0, 10);
            const inv = String(item.inv_code || '').trim().toUpperCase();
            if (!d || !inv) return;
            ampDailyMap.set(`${d}__${inv}`, {
                sap_qty: item.sap_qty === null || item.sap_qty === undefined || item.sap_qty === ''
                    ? null
                    : Number(item.sap_qty),
                updated_by_name: item.updated_by_name || '',
                updated_at: item.updated_at || ''
            });
        });

        ampNotesList = noteRows.map(n => ({
            id: n.id,
            work_date: String(n.work_date || '').trim().substring(0, 10),
            inv_code: String(n.inv_code || '').trim().toUpperCase(),
            note_content: String(n.note_content || '').trim(),
            operator_id: n.operator_id || '',
            operator_name: n.operator_name || '',
            created_at: toTaipeiTimeStr(n.created_at || '')
        }));
    }

    function getNotesForDrug(invUpper, dayStr = '') {
        const list = ampNotesList.filter(n => n.inv_code === invUpper);
        if (!dayStr) return list;
        return list.filter(n => n.work_date === dayStr);
    }

    async function collectAmpReport(startDate, endDate, station = '住院藥局') {
        const dates = enumerateDates(startDate, endDate);
        if (!dates.length) {
            await Swal.fire('日期區間錯誤', '結束日期不可早於開始日期', 'warning');
            return null;
        }
        if (dates.length > 7) {
            await Swal.fire('超過 7 天上限', '一次最多查詢 7 天，請縮短日期區間。', 'warning');
            return null;
        }

        let handovers = Array.isArray(window.handoverList) ? window.handoverList : [];
        if (!handovers.length) {
            handovers = await API.get('getHandovers', { station }).catch(() => []);
        }

        const rawTx = await API.get('getTransactions', {
            startDate: dates[0],
            endDate: dates[dates.length - 1],
            category: '全部',
            isCtrl: '1'
        }).catch(() => []);

        const validTx = (Array.isArray(rawTx) ? rawTx : []).filter(t => {
            if (t.record_status === '已作廢') return false;
            const ts = toTaipeiTimeStr(t.created_at);
            if (!ts) return false;
            if (t.record_category === '調劑') return (t.station || '').trim() === station;
            if (t.record_category === '調撥') {
                return (t.out_dept || '').trim() === station || (t.in_dept || '').trim() === station;
            }
            return false;
        });

        await loadPersistedAmpData(station, dates[0], dates[dates.length - 1]);

        const piDrugs = getPiCtrlDrugs();
        const rows = piDrugs.map(d => {
            const inv = String(d.inv_code || '').trim();
            const invUpper = inv.toUpperCase();
            const openingBalance = resolveOpeningBalanceBeforeDate(invUpper, dates[0], handovers);
            let runningBal = openingBalance;

            const dayCols = dates.map(dayStr => {
                const dayEndBoundary = `${dayStr} 23:59:59`;
                const dayTx = validTx.filter(t => {
                    const ts = toTaipeiTimeStr(t.created_at);
                    return ts.substring(0, 10) === dayStr && ts <= dayEndBoundary;
                });

                let inSum = 0;
                let outSum = 0;
                dayTx.forEach(t => {
                    if (String(t.inv_code || '').trim().toUpperCase() !== invUpper) return;
                    const io = classifyTxInOut(t, station);
                    inSum += io.inQty;
                    outSum += io.outQty;
                });

                runningBal = runningBal + inSum - outSum;
                const actualQty = runningBal;
                const persisted = ampDailyMap.get(`${dayStr}__${invUpper}`);
                const sapQty = persisted && persisted.sap_qty !== null && !isNaN(persisted.sap_qty)
                    ? persisted.sap_qty
                    : null;
                const diffQty = sapQty !== null ? (actualQty - sapQty) : null;
                const dayNotes = getNotesForDrug(invUpper, dayStr);
                const allNotes = getNotesForDrug(invUpper);

                return {
                    date: dayStr,
                    actualQty,
                    sapQty,
                    diffQty,
                    dayNoteCount: dayNotes.length,
                    totalNoteCount: allNotes.length
                };
            });

            return {
                inv_code: inv,
                price_code: d.price_code || '',
                drug_name: d.drug_name || '',
                dayCols
            };
        });

        return { station, dates, rows };
    }

    function renderAmpTable() {
        const container = document.getElementById('ctrlAmpPreSapContainer');
        const badge = document.getElementById('ctrlAmpDaysBadge');
        if (!container || !currentAmpReport) return;

        const { dates, rows } = currentAmpReport;
        if (badge) badge.textContent = `${dates.length} 天`;

        const kw = (document.getElementById('ctrlAmpKeyword')?.value || '').trim().toUpperCase();
        const filtered = rows.filter(r => {
            if (!kw) return true;
            return `${r.inv_code} ${r.price_code} ${r.drug_name}`.toUpperCase().includes(kw);
        });

        const dayGroupHeaders = dates
            .map(d => `<th colspan="3" class="table-dark">${API.escapeHtml(d.substring(5))}（23:59:59）</th>`)
            .join('');

        const daySubHeaders = dates
            .map(() => `<th>實際</th><th>SAP</th><th>帳差</th>`)
            .join('');

        const bodyHtml = filtered.length
            ? filtered.map((r, idx) => {
                const dayCells = r.dayCols.map(c => {
                    const sapValText = c.sapQty !== null ? String(c.sapQty) : '';
                    const hasDiff = c.diffQty !== null;
                    const diffText = hasDiff ? (c.diffQty > 0 ? `+${c.diffQty}` : String(c.diffQty)) : '-';
                    const diffCls = !hasDiff
                        ? 'text-muted'
                        : (c.diffQty === 0 ? 'text-success fw-bold' : 'text-danger fw-bold');

                    const noteBadgeHtml = c.dayNoteCount > 0
                        ? `<span class="badge bg-warning text-dark ms-1" title="當日 ${c.dayNoteCount} 則／累計 ${c.totalNoteCount} 則註記">📝 ${c.dayNoteCount}</span>`
                        : (c.totalNoteCount > 0
                            ? `<span class="badge bg-light text-dark border ms-1" title="有歷史註記（累計 ${c.totalNoteCount} 則）">📝 ${c.totalNoteCount}</span>`
                            : '');

                    return `
                        <td class="text-end font-monospace fw-bold">${c.actualQty}</td>
                        <td class="p-1">
                            <input type="number"
                                class="form-control form-control-sm text-end font-monospace amp-sap-input"
                                style="min-width: 68px;"
                                data-date="${API.escapeHtml(c.date)}"
                                data-inv="${API.escapeHtml(r.inv_code)}"
                                data-actual="${c.actualQty}"
                                value="${API.escapeHtml(sapValText)}"
                                placeholder="SAP">
                        </td>
                        <td class="text-end font-monospace ${diffCls}">
                            <span>${API.escapeHtml(diffText)}</span>
                            <button type="button"
                                class="btn btn-link btn-sm p-0 ms-1 text-decoration-none amp-note-btn"
                                data-date="${API.escapeHtml(c.date)}"
                                data-inv="${API.escapeHtml(r.inv_code)}"
                                data-name="${API.escapeHtml(r.drug_name)}"
                                title="查看歷史註記／新增註記">📝${noteBadgeHtml}</button>
                        </td>
                    `;
                }).join('');

                return `
                    <tr>
                        <td>${idx + 1}</td>
                        <td class="font-monospace fw-bold">${API.escapeHtml(r.inv_code)}</td>
                        <td class="text-start">${API.escapeHtml(r.drug_name)}</td>
                        ${dayCells}
                    </tr>
                `;
            }).join('')
            : `<tr><td colspan="${3 + dates.length * 3}" class="text-muted py-4">查無 PI 開頭的管制藥針劑品項</td></tr>`;

        container.innerHTML = `
            <table class="table table-bordered table-hover table-sm text-center align-middle small mb-0 bg-white">
                <thead class="table-danger">
                    <tr>
                        <th rowspan="2" style="width:45px;">#</th>
                        <th rowspan="2" style="width:110px;">藥品代碼</th>
                        <th rowspan="2" class="text-start" style="min-width:180px;">管制藥針劑名稱</th>
                        ${dayGroupHeaders}
                    </tr>
                    <tr>
                        ${daySubHeaders}
                    </tr>
                </thead>
                <tbody>${bodyHtml}</tbody>
            </table>
        `;

        bindAmpTableEvents();
    }

    function bindAmpTableEvents() {
        const container = document.getElementById('ctrlAmpPreSapContainer');
        if (!container) return;

        container.querySelectorAll('.amp-sap-input').forEach(inp => {
            const commitSap = async () => {
                const dayStr = inp.getAttribute('data-date');
                const invCode = inp.getAttribute('data-inv');
                const invUpper = String(invCode || '').trim().toUpperCase();
                const actualQty = Number(inp.getAttribute('data-actual') || 0);
                const rawVal = String(inp.value ?? '').trim();
                const sapQty = rawVal === '' ? null : Number(rawVal);

                if (sapQty !== null && isNaN(sapQty)) {
                    await Swal.fire('格式錯誤', '請輸入有效數字', 'warning');
                    return;
                }

                const prev = ampDailyMap.get(`${dayStr}__${invUpper}`);
                if (prev && prev.sap_qty === sapQty) return;

                try {
                    await API.post('saveAmpPreSapDaily', {
                        station: '住院藥局',
                        work_date: dayStr,
                        inv_code: invUpper,
                        actual_qty: actualQty,
                        sap_qty: sapQty,
                        operator_id: window.currentUser?.empId || '',
                        operator_name: window.currentUser?.name || ''
                    });
                    await refreshAmpView();
                } catch (err) {
                    await Swal.fire('儲存失敗', err.message || '無法儲存 SAP 數量', 'error');
                }
            };

            inp.addEventListener('change', commitSap);
            inp.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    inp.blur();
                }
            });
        });

        container.querySelectorAll('.amp-note-btn').forEach(btn => {
            btn.addEventListener('click', async () => {
                const dayStr = btn.getAttribute('data-date') || getTaipeiTodayStr();
                const invCode = (btn.getAttribute('data-inv') || '').toUpperCase();
                const drugName = btn.getAttribute('data-name') || '';
                await openAmpNoteDiaryModal(invCode, drugName, dayStr);
            });
        });
    }

    async function openAmpNoteDiaryModal(invUpper, drugName, targetDate) {
        const history = ampNotesList
            .filter(n => n.inv_code === invUpper)
            .sort((a, b) => String(b.created_at || b.work_date).localeCompare(String(a.created_at || a.work_date)));

        const historyHtml = history.length
            ? history.map(item => `
                <div class="border rounded p-2 mb-2 bg-light ${item.work_date === targetDate ? 'border-danger' : ''}">
                    <div class="d-flex justify-content-between small text-muted mb-1">
                        <span><strong>日期：</strong>${API.escapeHtml(item.work_date || '-')}</span>
                        <span>${API.escapeHtml(item.operator_name || item.operator_id || '-')}｜${API.escapeHtml(item.created_at || '')}</span>
                    </div>
                    <div class="text-dark">${API.escapeHtml(item.note_content)}</div>
                </div>
            `).join('')
            : '<div class="text-muted small py-2">尚無歷史註記紀錄</div>';

        const res = await Swal.fire({
            title: `📝 註記軌跡｜${API.escapeHtml(invUpper)}`,
            width: 600,
            html: `
                <div class="text-start">
                    <div class="small text-secondary mb-2">${API.escapeHtml(drugName)}</div>
                    <div class="mb-3" style="max-height: 240px; overflow-y: auto;">
                        ${historyHtml}
                    </div>
                    <label for="swalAmpNoteDate" class="form-label small fw-bold mb-1">註記日期</label>
                    <input type="date" id="swalAmpNoteDate" class="form-control form-control-sm mb-2" value="${API.escapeHtml(targetDate)}">
                    <label for="swalAmpNoteText" class="form-label small fw-bold text-danger mb-1">新增交接／帳差註記</label>
                    <textarea id="swalAmpNoteText" class="form-control form-control-sm" rows="3" placeholder="輸入帳差原因或交接說明..."></textarea>
                </div>
            `,
            showCancelButton: true,
            confirmButtonText: '儲存新註記',
            cancelButtonText: '關閉',
            confirmButtonColor: '#dc3545',
            preConfirm: () => {
                const nDate = (document.getElementById('swalAmpNoteDate')?.value || '').trim();
                const content = (document.getElementById('swalAmpNoteText')?.value || '').trim();
                if (!content) {
                    Swal.showValidationMessage('請輸入註記內容');
                    return false;
                }
                return { work_date: nDate || targetDate, note_content: content };
            }
        });

        if (!res.isConfirmed || !res.value) return;

        try {
            await API.post('addAmpPreSapNote', {
                station: '住院藥局',
                work_date: res.value.work_date,
                inv_code: invUpper,
                note_content: res.value.note_content,
                operator_id: window.currentUser?.empId || '',
                operator_name: window.currentUser?.name || ''
            });
            await refreshAmpView();
        } catch (err) {
            await Swal.fire('儲存失敗', err.message || '無法新增註記', 'error');
        }
    }

    async function refreshAmpView() {
        if (isAmpLoading) return;
        const sEl = document.getElementById('ctrlAmpStartDate');
        const eEl = document.getElementById('ctrlAmpEndDate');
        const today = getTaipeiTodayStr();
        const sVal = sEl?.value || today;
        const eVal = eEl?.value || sVal;

        isAmpLoading = true;
        try {
            currentAmpReport = await collectAmpReport(sVal, eVal, '住院藥局');
            renderAmpTable();
        } finally {
            isAmpLoading = false;
        }
    }

    window.initCtrlAmpPreSapView = async function () {
        const today = getTaipeiTodayStr();
        const sEl = document.getElementById('ctrlAmpStartDate');
        const eEl = document.getElementById('ctrlAmpEndDate');
        if (sEl && !sEl.value) sEl.value = today;
        if (eEl && !eEl.value) eEl.value = today;
        await refreshAmpView();
    };

    document.addEventListener('DOMContentLoaded', () => {
        document.getElementById('ctrlAmpSearchBtn')?.addEventListener('click', refreshAmpView);
        document.getElementById('ctrlAmpKeyword')?.addEventListener('input', renderAmpTable);

        ['ctrlAmpStartDate', 'ctrlAmpEndDate'].forEach(id => {
            document.getElementById(id)?.addEventListener('change', refreshAmpView);
        });

        document.getElementById('ctrlAmpTodayBtn')?.addEventListener('click', async () => {
            const today = getTaipeiTodayStr();
            const sEl = document.getElementById('ctrlAmpStartDate');
            const eEl = document.getElementById('ctrlAmpEndDate');
            if (sEl) sEl.value = today;
            if (eEl) eEl.value = today;
            await refreshAmpView();
        });

        document.getElementById('ctrlAmpWeekBtn')?.addEventListener('click', async () => {
            const today = getTaipeiTodayStr();
            const todayMs = parseDateToUtcMs(today);
            const startStr = formatUtcMsToDateStr(todayMs - 6 * 86400 * 1000);
            const sEl = document.getElementById('ctrlAmpStartDate');
            const eEl = document.getElementById('ctrlAmpEndDate');
            if (sEl) sEl.value = startStr;
            if (eEl) eEl.value = today;
            await refreshAmpView();
        });
    });
})();
