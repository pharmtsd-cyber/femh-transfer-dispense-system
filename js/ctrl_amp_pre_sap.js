// js/ctrl_amp_pre_sap.js
(function () {
    let ampDailyMap = new Map(); // key: `${dateStr}__${invUpper}` -> { sap_qty, pre_sap_qty, updated_by_name, updated_at }
    let ampNotesList = [];      // 該 PI 藥品的歷程註記清單
    let currentAmpReport = null;
    let isAmpLoading = false;
    let isAmpSaving = false;
    const dirtySapKeys = new Set();

    function getTaipeiDateStrByOffset(offsetDays = 0) {
        const ms = Date.now() + 8 * 3600 * 1000 - offsetDays * 86400 * 1000;
        return new Date(ms).toISOString().split('T')[0];
    }

    function getTaipeiTodayStr() {
        return getTaipeiDateStrByOffset(0);
    }

    function getTaipeiYesterdayStr() {
        return getTaipeiDateStrByOffset(1);
    }

    function getTaipeiDayBeforeYesterdayStr() {
        return getTaipeiDateStrByOffset(2);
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

    function updateSaveBtnState() {
        const btn = document.getElementById('ctrlAmpSaveAllBtn');
        if (!btn) return;
        const cnt = dirtySapKeys.size;
        btn.innerHTML = cnt > 0
            ? `💾 儲存 SAP <span class="badge bg-warning text-dark ms-1">${cnt}</span>`
            : '💾 儲存 SAP';
    }

    function syncDaysBadgeOnly() {
        const badge = document.getElementById('ctrlAmpDaysBadge');
        if (!badge) return;
        const sVal = document.getElementById('ctrlAmpStartDate')?.value || '';
        const eVal = document.getElementById('ctrlAmpEndDate')?.value || '';
        const dates = enumerateDates(sVal, eVal);
        badge.textContent = dates.length ? `${dates.length} 天` : '待查詢';
    }

    function parseNullableQty(raw) {
        if (raw === null || raw === undefined || String(raw).trim() === '') return null;
        const n = Number(raw);
        return isNaN(n) ? NaN : n;
    }

    function calcAmpPreSapDiff(actualVal, sapVal, preSapVal) {
        const act = Number(actualVal ?? 0);
        const sapNum = parseNullableQty(sapVal);
        const preNum = parseNullableQty(preSapVal);
        if ((sapNum !== null && isNaN(sapNum)) || (preNum !== null && isNaN(preNum))) {
            return NaN;
        }
        if (sapNum === null && preNum === null) return null;
        return act - (sapNum ?? 0) - (preNum ?? 0);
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
            const parsedSap = parseNullableQty(item.sap_qty);
            const parsedPreSap = parseNullableQty(item.pre_sap_qty);
            ampDailyMap.set(`${d}__${inv}`, {
                sap_qty: parsedSap !== null && !isNaN(parsedSap) ? parsedSap : null,
                pre_sap_qty: parsedPreSap !== null && !isNaN(parsedPreSap) ? parsedPreSap : null,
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

    function getNotesForDrug(invUpper) {
        return ampNotesList.filter(n => n.inv_code === invUpper);
    }

    function calcSignedDeltaForStation(tx, station) {
        const cat = String(tx?.record_category || '').trim();
        const rawQ = Number(tx?.quantity || 0);
        const absQ = Math.abs(rawQ);
        if (cat === '調撥') {
            const outD = String(tx?.out_dept || '').trim();
            const inD = String(tx?.in_dept || '').trim();
            if (inD === station && outD !== station) return absQ;
            if (outD === station && inD !== station) return -absQ;
            return 0;
        }
        if (cat === '調劑') {
            return String(tx?.station || '').trim() === station ? rawQ : 0;
        }
        return 0;
    }

    async function collectAmpReport(startDate, endDate, station = '住院藥局') {
        const dates = enumerateDates(startDate, endDate);
        if (!dates.length) {
            await Swal.fire('日期區間錯誤', '結束日期不可早於開始日期', 'warning');
            return null;
        }
        if (dates.length > 31) {
            await Swal.fire('日期區間過長', '單次最多拼接 31 天，請縮短日期區間。', 'warning');
            return null;
        }

        const todayStr = getTaipeiTodayStr();
        const queryEndDate = todayStr > dates[dates.length - 1] ? todayStr : dates[dates.length - 1];

        // 1. 取得住院藥局「當下」真正的即時結存 + 從起日到今天的全部正常管制藥異動
        const [rtRes, rawTx] = await Promise.all([
            API.get('getCtrlRealtimeBalances', { station }).catch(() => null),
            API.get('getTransactions', {
                startDate: dates[0],
                endDate: queryEndDate,
                category: '全部',
                isCtrl: '1'
            }).catch(() => [])
        ]);

        const rtBalMap = (rtRes && rtRes.balances && typeof rtRes.balances === 'object')
            ? rtRes.balances
            : null;

        const validTx = (Array.isArray(rawTx) ? rawTx : []).filter(t => {
            if (!t || t.record_status === '已作廢') return false;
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
            const drugNotes = getNotesForDrug(invUpper);

            // 取得此藥品目前在住院藥局的即時結存
            let currentRtBal = null;
            if (rtBalMap) {
                if (Object.prototype.hasOwnProperty.call(rtBalMap, invUpper)) {
                    currentRtBal = Number(rtBalMap[invUpper] ?? 0);
                } else {
                    const matchedKey = Object.keys(rtBalMap).find(k => k.toUpperCase() === invUpper);
                    if (matchedKey) currentRtBal = Number(rtBalMap[matchedKey] ?? 0);
                }
            }

            const drugTx = validTx.filter(t => String(t.inv_code || '').trim().toUpperCase() === invUpper);

            const dayCols = dates.map(dayStr => {
                const dayEndBoundary = `${dayStr} 23:59:59`;
                // 核心公式：當天最後結存 = 目前即時結存 - (當天 23:59:59 之後的所有異動淨額)
                let postDayDeltaSum = 0;
                drugTx.forEach(t => {
                    const ts = toTaipeiTimeStr(t.created_at);
                    if (ts && ts > dayEndBoundary) {
                        postDayDeltaSum += calcSignedDeltaForStation(t, station);
                    }
                });

                const actualQty = (currentRtBal !== null && !isNaN(currentRtBal))
                    ? (currentRtBal - postDayDeltaSum)
                    : 0;

                const key = `${dayStr}__${invUpper}`;
                const persisted = ampDailyMap.get(key);
                const sapQty = persisted && persisted.sap_qty !== null && !isNaN(persisted.sap_qty)
                    ? persisted.sap_qty
                    : null;
                const preSapQty = persisted && persisted.pre_sap_qty !== null && !isNaN(persisted.pre_sap_qty)
                    ? persisted.pre_sap_qty
                    : null;
                const diffQty = calcAmpPreSapDiff(actualQty, sapQty, preSapQty);

                return {
                    date: dayStr,
                    actualQty,
                    sapQty,
                    preSapQty,
                    diffQty,
                    isDirty: dirtySapKeys.has(key)
                };
            });

            return {
                inv_code: inv,
                price_code: d.price_code || '',
                drug_name: d.drug_name || '',
                noteCount: drugNotes.length,
                dayCols
            };
        });

        return { station, dates, rows };
    }

    function formatDiffDisplay(actualQty, sapQty, preSapQty) {
        const diff = calcAmpPreSapDiff(actualQty, sapQty, preSapQty);
        if (diff === null || diff === undefined || isNaN(diff)) {
            return { text: '-', cls: 'text-muted' };
        }
        const text = diff > 0 ? `+${diff}` : String(diff);
        const cls = diff === 0 ? 'text-success fw-bold' : 'text-danger fw-bold';
        return { text, cls };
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

        const subColStyle = 'width: 72px; min-width: 72px; max-width: 72px; white-space: nowrap;';

        const dayGroupHeaders = dates
            .map(d => `<th colspan="4" class="table-dark">${API.escapeHtml(d.substring(5))}</th>`)
            .join('');

        const daySubHeaders = dates
            .map(() => `<th style="${subColStyle}">實際</th><th style="${subColStyle}">SAP</th><th style="${subColStyle}">預入帳</th><th style="${subColStyle}">帳差</th>`)
            .join('');

        const bodyHtml = filtered.length
            ? filtered.map((r, idx) => {
                const noteBadge = r.noteCount > 0
                    ? `<span class="badge bg-warning text-dark ms-1">📝 ${r.noteCount}</span>`
                    : '';

                const dayCells = r.dayCols.map(c => {
                    const key = `${c.date}__${String(r.inv_code).toUpperCase()}`;
                    const sapValText = c.sapQty !== null ? String(c.sapQty) : '';
                    const preSapValText = c.preSapQty !== null ? String(c.preSapQty) : '';
                    const diffInfo = formatDiffDisplay(c.actualQty, c.sapQty, c.preSapQty);
                    const dirtyBorderCls = dirtySapKeys.has(key) ? 'border-warning bg-warning bg-opacity-10' : '';

                    return `
                        <td class="text-end font-monospace fw-bold" style="${subColStyle}">${c.actualQty}</td>
                        <td class="p-1" style="${subColStyle}">
                            <input type="number"
                                class="form-control form-control-sm text-end font-monospace amp-sap-input ${dirtyBorderCls}"
                                style="width: 100%;"
                                data-field="sap"
                                data-key="${API.escapeHtml(key)}"
                                data-date="${API.escapeHtml(c.date)}"
                                data-inv="${API.escapeHtml(r.inv_code)}"
                                data-actual="${c.actualQty}"
                                value="${API.escapeHtml(sapValText)}"
                                placeholder="">
                        </td>
                        <td class="p-1" style="${subColStyle}">
                            <input type="number"
                                class="form-control form-control-sm text-end font-monospace amp-presap-input ${dirtyBorderCls}"
                                style="width: 100%;"
                                data-field="pre_sap"
                                data-key="${API.escapeHtml(key)}"
                                data-date="${API.escapeHtml(c.date)}"
                                data-inv="${API.escapeHtml(r.inv_code)}"
                                data-actual="${c.actualQty}"
                                value="${API.escapeHtml(preSapValText)}"
                                placeholder="">
                        </td>
                        <td class="text-end font-monospace amp-diff-cell ${diffInfo.cls}" style="${subColStyle}" data-key="${API.escapeHtml(key)}">${API.escapeHtml(diffInfo.text)}</td>
                    `;
                }).join('');

                return `
                    <tr>
                        <td>${idx + 1}</td>
                        <td class="font-monospace fw-bold">${API.escapeHtml(r.inv_code)}</td>
                        <td class="text-start">
                            <div class="d-flex justify-content-between align-items-center gap-2">
                                <span class="text-truncate">${API.escapeHtml(r.drug_name)}</span>
                                <button type="button"
                                    class="btn btn-sm btn-outline-secondary py-0 px-2 flex-shrink-0 amp-row-note-btn"
                                    data-inv="${API.escapeHtml(r.inv_code)}"
                                    data-name="${API.escapeHtml(r.drug_name)}"
                                    title="查看歷程註記／新增註記">NOTE${noteBadge}</button>
                            </div>
                        </td>
                        ${dayCells}
                    </tr>
                `;
            }).join('')
            : `<tr><td colspan="${3 + dates.length * 4}" class="text-muted py-4">查無管制藥針劑品項</td></tr>`;

        container.innerHTML = `
            <table class="table table-bordered table-hover table-sm text-center align-middle small mb-0 bg-white">
                <thead class="table-danger">
                    <tr>
                        <th rowspan="2" style="width:45px;">#</th>
                        <th rowspan="2" style="width:110px;">藥品代碼</th>
                        <th rowspan="2" class="text-start">管制藥針劑名稱</th>
                        ${dayGroupHeaders}
                    </tr>
                    <tr>
                        ${daySubHeaders}
                    </tr>
                </thead>
                <tbody>${bodyHtml}</tbody>
            </table>
        `;

        updateSaveBtnState();
        bindAmpTableEvents();
    }

    function stageSapDraftInMemory(inp) {
        const container = document.getElementById('ctrlAmpPreSapContainer');
        const key = inp.getAttribute('data-key');
        const dayStr = inp.getAttribute('data-date');
        const invUpper = String(inp.getAttribute('data-inv') || '').trim().toUpperCase();
        const actualQty = Number(inp.getAttribute('data-actual') || 0);
        const field = inp.getAttribute('data-field');

        const parsedNum = parseNullableQty(inp.value);
        if (parsedNum !== null && isNaN(parsedNum)) {
            return { ok: false, message: '請輸入有效數字' };
        }

        const prevEntry = ampDailyMap.get(key) || {
            sap_qty: null,
            pre_sap_qty: null,
            updated_by_name: '',
            updated_at: ''
        };

        const nextSap = field === 'sap' ? parsedNum : prevEntry.sap_qty;
        const nextPreSap = field === 'pre_sap' ? parsedNum : prevEntry.pre_sap_qty;

        if (prevEntry.sap_qty !== nextSap || prevEntry.pre_sap_qty !== nextPreSap) {
            ampDailyMap.set(key, {
                sap_qty: nextSap,
                pre_sap_qty: nextPreSap,
                updated_by_name: window.currentUser?.name || window.currentUser?.empId || '',
                updated_at: new Date().toISOString()
            });
            dirtySapKeys.add(key);
            container?.querySelectorAll(`input[data-key="${CSS.escape(key)}"]`).forEach(el => {
                el.classList.add('border-warning', 'bg-warning', 'bg-opacity-10');
            });
            updateSaveBtnState();
        }

        if (currentAmpReport) {
            const row = currentAmpReport.rows.find(r => String(r.inv_code).toUpperCase() === invUpper);
            const col = row?.dayCols.find(c => c.date === dayStr);
            if (col) {
                col.sapQty = nextSap;
                col.preSapQty = nextPreSap;
                col.diffQty = calcAmpPreSapDiff(actualQty, nextSap, nextPreSap);
            }
        }

        const diffCell = container?.querySelector(`.amp-diff-cell[data-key="${CSS.escape(key)}"]`);
        if (diffCell) {
            const diffInfo = formatDiffDisplay(actualQty, nextSap, nextPreSap);
            diffCell.className = `text-end font-monospace amp-diff-cell ${diffInfo.cls}`;
            diffCell.textContent = diffInfo.text;
        }

        return { ok: true };
    }

    async function persistDirtySapRecords() {
        if (isAmpSaving) return;

        const container = document.getElementById('ctrlAmpPreSapContainer');
        container?.querySelectorAll('.amp-sap-input, .amp-presap-input').forEach(inp => {
            stageSapDraftInMemory(inp);
        });

        if (!dirtySapKeys.size || !currentAmpReport) {
            await Swal.fire({ icon: 'info', title: '沒有待儲存的 SAP／預入帳變更', timer: 1000, showConfirmButton: false });
            return;
        }

        const actualLookup = new Map();
        currentAmpReport.rows.forEach(r => {
            const invUpper = String(r.inv_code || '').trim().toUpperCase();
            r.dayCols.forEach(c => {
                actualLookup.set(`${c.date}__${invUpper}`, c.actualQty);
            });
        });

        isAmpSaving = true;
        try {
            const keysToSave = Array.from(dirtySapKeys);
            for (const key of keysToSave) {
                const [dayStr, invUpper] = key.split('__');
                const entry = ampDailyMap.get(key);
                const actualQty = actualLookup.get(key) ?? 0;
                const sapQty = entry ? entry.sap_qty : null;
                const preSapQty = entry ? entry.pre_sap_qty : null;

                await API.post('saveAmpPreSapDaily', {
                    station: '住院藥局',
                    work_date: dayStr,
                    inv_code: invUpper,
                    actual_qty: actualQty,
                    sap_qty: sapQty,
                    pre_sap_qty: preSapQty,
                    operator_id: window.currentUser?.empId || '',
                    operator_name: window.currentUser?.name || ''
                });
                dirtySapKeys.delete(key);
            }

            updateSaveBtnState();
            await runAmpQueryAndSettle(false);
            await Swal.fire({ icon: 'success', title: '已批次儲存 SAP 與預入帳數量', timer: 1100, showConfirmButton: false });
        } catch (err) {
            await Swal.fire('儲存失敗', err.message || '無法儲存 SAP 與預入帳數量', 'error');
        } finally {
            isAmpSaving = false;
        }
    }

    function bindAmpTableEvents() {
        const container = document.getElementById('ctrlAmpPreSapContainer');
        if (!container) return;

        container.querySelectorAll('.amp-sap-input, .amp-presap-input').forEach(inp => {
            inp.addEventListener('input', () => {
                stageSapDraftInMemory(inp);
            });

            inp.addEventListener('keydown', async (e) => {
                if (e.key !== 'Enter') return;
                e.preventDefault();

                const res = stageSapDraftInMemory(inp);
                if (!res.ok) {
                    await Swal.fire('格式錯誤', res.message, 'warning');
                    return;
                }

                const dayStr = inp.getAttribute('data-date');
                const field = inp.getAttribute('data-field');
                const selector = field === 'pre_sap'
                    ? `.amp-presap-input[data-date="${CSS.escape(dayStr)}"]`
                    : `.amp-sap-input[data-date="${CSS.escape(dayStr)}"]`;
                const sameDayInputs = Array.from(container.querySelectorAll(selector));
                const curIdx = sameDayInputs.indexOf(inp);
                if (curIdx >= 0 && curIdx + 1 < sameDayInputs.length) {
                    const nextInp = sameDayInputs[curIdx + 1];
                    nextInp.focus();
                    nextInp.select?.();
                }
            });
        });

        container.querySelectorAll('.amp-row-note-btn').forEach(btn => {
            btn.addEventListener('click', async () => {
                const invCode = (btn.getAttribute('data-inv') || '').toUpperCase();
                const drugName = btn.getAttribute('data-name') || '';
                await openAmpNoteDiaryModal(invCode, drugName);
            });
        });
    }

    async function openAmpNoteDiaryModal(invUpper, drugName) {
        const defaultCheckDate = getTaipeiTodayStr();
        const currentPharmacist = window.currentUser?.name || window.currentUser?.empId || '未登入藥師';

        const allHistory = ampNotesList
            .filter(n => n.inv_code === invUpper)
            .sort((a, b) => String(b.created_at || b.work_date).localeCompare(String(a.created_at || a.work_date)));

        const uniqueDates = Array.from(new Set(allHistory.map(n => n.work_date).filter(Boolean)));

        const res = await Swal.fire({
            title: `📝 歷程註記｜${API.escapeHtml(invUpper)}`,
            width: 640,
            html: `
                <div class="text-start">
                    <div class="small text-secondary mb-2">${API.escapeHtml(drugName)}</div>

                    <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
                        <div class="d-flex align-items-center gap-2">
                            <span class="small fw-bold">歷程（${allHistory.length} 筆）</span>
                            <select id="swalAmpFilterDate" class="form-select form-select-sm" style="width: auto;">
                                <option value="">全部日期</option>
                                ${uniqueDates.map(d => `<option value="${API.escapeHtml(d)}">${API.escapeHtml(d)}</option>`).join('')}
                            </select>
                        </div>
                        <button type="button" id="swalAmpToggleAllBtn" class="btn btn-sm btn-outline-secondary py-0 px-2" ${allHistory.length <= 5 ? 'style="display:none;"' : ''}>
                            顯示全部
                        </button>
                    </div>

                    <div id="swalAmpHistoryList" class="border rounded p-2 mb-3 bg-light" style="max-height: 180px; overflow-y: auto;"></div>

                    <div class="border-top pt-2">
                        <div class="row g-2 mb-2">
                            <div class="col-sm-6">
                                <label for="swalAmpNoteDate" class="form-label small fw-bold mb-1">查核日期（預設今天）</label>
                                <input type="date" id="swalAmpNoteDate" class="form-control form-control-sm" value="${API.escapeHtml(defaultCheckDate)}">
                            </div>
                            <div class="col-sm-6">
                                <label class="form-label small fw-bold mb-1">藥師</label>
                                <input type="text" class="form-control form-control-sm bg-white" value="${API.escapeHtml(currentPharmacist)}" readonly>
                            </div>
                        </div>
                        <label for="swalAmpNoteText" class="form-label small fw-bold text-danger mb-1">新增 NOTE</label>
                        <textarea id="swalAmpNoteText" class="form-control form-control-sm" rows="2" placeholder=""></textarea>
                    </div>
                </div>
            `,
            showCancelButton: true,
            confirmButtonText: '新增註記',
            cancelButtonText: '關閉',
            confirmButtonColor: '#dc3545',
            didOpen: () => {
                const filterSel = document.getElementById('swalAmpFilterDate');
                const toggleBtn = document.getElementById('swalAmpToggleAllBtn');
                const listBox = document.getElementById('swalAmpHistoryList');
                let showAll = false;

                const renderList = () => {
                    const pickedDate = filterSel?.value || '';
                    const filtered = pickedDate
                        ? allHistory.filter(item => item.work_date === pickedDate)
                        : allHistory;

                    const visibleItems = (!showAll && !pickedDate) ? filtered.slice(0, 5) : filtered;

                    if (toggleBtn) {
                        if (!pickedDate && filtered.length > 5) {
                            toggleBtn.style.display = '';
                            toggleBtn.textContent = showAll ? '只看最新 5 筆' : `顯示全部（${filtered.length}）`;
                        } else {
                            toggleBtn.style.display = 'none';
                        }
                    }

                    if (!visibleItems.length) {
                        listBox.innerHTML = '<div class="text-muted small py-2 text-center">此條件下尚無歷程註記</div>';
                        return;
                    }

                    listBox.innerHTML = visibleItems.map(item => `
                        <div class="py-1 px-2 mb-1 bg-white border rounded small">
                            <div class="d-flex justify-content-between text-muted" style="font-size: 0.78rem;">
                                <span><strong>${API.escapeHtml(item.work_date || '-')}</strong>｜${API.escapeHtml(item.operator_name || item.operator_id || '-')}</span>
                                <span class="font-monospace">${API.escapeHtml(item.created_at || '')}</span>
                            </div>
                            <div class="text-dark mt-1" style="white-space: pre-wrap; word-break: break-word;">${API.escapeHtml(item.note_content)}</div>
                        </div>
                    `).join('');
                };

                filterSel?.addEventListener('change', () => {
                    showAll = false;
                    renderList();
                });

                toggleBtn?.addEventListener('click', () => {
                    showAll = !showAll;
                    renderList();
                });

                renderList();
            },
            preConfirm: () => {
                const checkDate = (document.getElementById('swalAmpNoteDate')?.value || '').trim();
                const content = (document.getElementById('swalAmpNoteText')?.value || '').trim();
                if (!content) {
                    Swal.showValidationMessage('請輸入 NOTE 內容');
                    return false;
                }
                return {
                    work_date: checkDate || defaultCheckDate,
                    note_content: content
                };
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
            await runAmpQueryAndSettle(false);
        } catch (err) {
            await Swal.fire('儲存失敗', err.message || '無法新增註記', 'error');
        }
    }

    async function runAmpQueryAndSettle(resetDrafts = true) {
        if (isAmpLoading) return;
        const sEl = document.getElementById('ctrlAmpStartDate');
        const eEl = document.getElementById('ctrlAmpEndDate');
        const defStart = getTaipeiDayBeforeYesterdayStr();
        const defEnd = getTaipeiYesterdayStr();
        const sVal = sEl?.value || defStart;
        const eVal = eEl?.value || defEnd;

        if (resetDrafts) {
            dirtySapKeys.clear();
        }

        isAmpLoading = true;
        try {
            currentAmpReport = await collectAmpReport(sVal, eVal, '住院藥局');
            renderAmpTable();
        } finally {
            isAmpLoading = false;
        }
    }

    window.initCtrlAmpPreSapView = async function () {
        const defStart = getTaipeiDayBeforeYesterdayStr();
        const defEnd = getTaipeiYesterdayStr();
        const sEl = document.getElementById('ctrlAmpStartDate');
        const eEl = document.getElementById('ctrlAmpEndDate');
        if (sEl && !sEl.value) sEl.value = defStart;
        if (eEl && !eEl.value) eEl.value = defEnd;
        dirtySapKeys.clear();
        await runAmpQueryAndSettle(true);
    };

    document.addEventListener('DOMContentLoaded', () => {
        document.getElementById('ctrlAmpSearchBtn')?.addEventListener('click', () => runAmpQueryAndSettle(true));
        document.getElementById('ctrlAmpSaveAllBtn')?.addEventListener('click', persistDirtySapRecords);
        document.getElementById('ctrlAmpKeyword')?.addEventListener('input', renderAmpTable);

        ['ctrlAmpStartDate', 'ctrlAmpEndDate'].forEach(id => {
            document.getElementById(id)?.addEventListener('change', () => {
                dirtySapKeys.clear();
                updateSaveBtnState();
                syncDaysBadgeOnly();
            });
        });

        document.getElementById('ctrlAmpDefaultPrevTwoBtn')?.addEventListener('click', async () => {
            const sEl = document.getElementById('ctrlAmpStartDate');
            const eEl = document.getElementById('ctrlAmpEndDate');
            if (sEl) sEl.value = getTaipeiDayBeforeYesterdayStr();
            if (eEl) eEl.value = getTaipeiYesterdayStr();
            await runAmpQueryAndSettle(true);
        });

        document.getElementById('ctrlAmpWeekBtn')?.addEventListener('click', async () => {
            const yesterday = getTaipeiYesterdayStr();
            const yMs = parseDateToUtcMs(yesterday);
            const startStr = formatUtcMsToDateStr(yMs - 6 * 86400 * 1000);
            const sEl = document.getElementById('ctrlAmpStartDate');
            const eEl = document.getElementById('ctrlAmpEndDate');
            if (sEl) sEl.value = startStr;
            if (eEl) eEl.value = yesterday;
            await runAmpQueryAndSettle(true);
        });
    });
})();
