// js/ctrl_amp_pre_sap.js
(function () {
    let ampDailyMap = new Map(); // key: `${dateStr}__${invUpper}`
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

    function getNotesForDrug(invUpper) {
        return ampNotesList.filter(n => n.inv_code === invUpper);
    }

    // 取得該管制藥針劑在該日「最終的即時結存量」
    function resolveDayFinalBalance(invUpper, dayStr, station, allValidTx, fallbackRunningBal) {
        const dayEndBoundary = `${dayStr} 23:59:59`;
        const dayTx = (allValidTx || [])
            .filter(t => {
                if (String(t.inv_code || '').trim().toUpperCase() !== invUpper) return false;
                const ts = toTaipeiTimeStr(t.created_at);
                return ts.substring(0, 10) === dayStr && ts <= dayEndBoundary;
            })
            .sort((a, b) => {
                const ta = toTaipeiTimeStr(a.created_at);
                const tb = toTaipeiTimeStr(b.created_at);
                if (ta !== tb) return ta.localeCompare(tb);
                return Number(a.id || 0) - Number(b.id || 0);
            });

        let calcBal = fallbackRunningBal;
        let lastRowBalanceAfter = null;

        dayTx.forEach(t => {
            const io = classifyTxInOut(t, station);
            calcBal = calcBal + io.inQty - io.outQty;
            if (t.balance_after !== null && t.balance_after !== undefined && t.balance_after !== '') {
                const parsedBal = Number(t.balance_after);
                if (!isNaN(parsedBal)) {
                    lastRowBalanceAfter = parsedBal;
                }
            }
        });

        // 該日有異動紀錄且帶 balance_after 時，直接取當天最後一筆的即時結存量；否則用推算結存
        return lastRowBalanceAfter !== null ? lastRowBalanceAfter : calcBal;
    }

    async function collectAmpReport(startDate, endDate, station = '住院藥局', keepLocalDrafts = false) {
        const dates = enumerateDates(startDate, endDate);
        if (!dates.length) {
            await Swal.fire('日期區間錯誤', '結束日期不可早於開始日期', 'warning');
            return null;
        }
        if (dates.length > 31) {
            await Swal.fire('日期區間過長', '單次最多拼接 31 天，請縮短日期區間。', 'warning');
            return null;
        }

        const prevDraftMap = keepLocalDrafts ? new Map(ampDailyMap) : null;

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

        if (prevDraftMap && dirtySapKeys.size > 0) {
            dirtySapKeys.forEach(k => {
                if (prevDraftMap.has(k)) {
                    ampDailyMap.set(k, prevDraftMap.get(k));
                }
            });
        }

        const piDrugs = getPiCtrlDrugs();
        const rows = piDrugs.map(d => {
            const inv = String(d.inv_code || '').trim();
            const invUpper = inv.toUpperCase();
            const openingBalance = resolveOpeningBalanceBeforeDate(invUpper, dates[0], handovers);
            let runningBal = openingBalance;
            const drugNotes = getNotesForDrug(invUpper);

            const dayCols = dates.map(dayStr => {
                const actualQty = resolveDayFinalBalance(invUpper, dayStr, station, validTx, runningBal);
                runningBal = actualQty;

                const key = `${dayStr}__${invUpper}`;
                const persisted = ampDailyMap.get(key);
                const sapQty = persisted && persisted.sap_qty !== null && !isNaN(persisted.sap_qty)
                    ? persisted.sap_qty
                    : null;
                const diffQty = sapQty !== null ? (actualQty - sapQty) : null;

                return {
                    date: dayStr,
                    actualQty,
                    sapQty,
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

    function renderAmpTable(focusTarget = null) {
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
            .map(d => `<th colspan="3" class="table-dark">${API.escapeHtml(d.substring(5))}</th>`)
            .join('');

        const daySubHeaders = dates
            .map(() => `<th>實際</th><th>SAP</th><th>帳差</th>`)
            .join('');

        const bodyHtml = filtered.length
            ? filtered.map((r, idx) => {
                const noteBadge = r.noteCount > 0
                    ? `<span class="badge bg-warning text-dark ms-1">📝 ${r.noteCount}</span>`
                    : '';

                const dayCells = r.dayCols.map(c => {
                    const sapValText = c.sapQty !== null ? String(c.sapQty) : '';
                    const hasDiff = c.diffQty !== null;
                    const diffText = hasDiff ? (c.diffQty > 0 ? `+${c.diffQty}` : String(c.diffQty)) : '-';
                    const diffCls = !hasDiff
                        ? 'text-muted'
                        : (c.diffQty === 0 ? 'text-success fw-bold' : 'text-danger fw-bold');
                    const dirtyBorderCls = c.isDirty ? 'border-warning bg-warning bg-opacity-10' : '';

                    return `
                        <td class="text-end font-monospace fw-bold">${c.actualQty}</td>
                        <td class="p-1">
                            <input type="number"
                                class="form-control form-control-sm text-end font-monospace amp-sap-input ${dirtyBorderCls}"
                                style="min-width: 68px;"
                                data-date="${API.escapeHtml(c.date)}"
                                data-inv="${API.escapeHtml(r.inv_code)}"
                                data-actual="${c.actualQty}"
                                value="${API.escapeHtml(sapValText)}"
                                placeholder="SAP">
                        </td>
                        <td class="text-end font-monospace ${diffCls}">${API.escapeHtml(diffText)}</td>
                    `;
                }).join('');

                return `
                    <tr>
                        <td>${idx + 1}</td>
                        <td class="font-monospace fw-bold">${API.escapeHtml(r.inv_code)}</td>
                        <td class="text-start">
                            <div class="d-flex justify-content-between align-items-center gap-2">
                                <span>${API.escapeHtml(r.drug_name)}</span>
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
            : `<tr><td colspan="${3 + dates.length * 3}" class="text-muted py-4">查無管制藥針劑品項</td></tr>`;

        container.innerHTML = `
            <table class="table table-bordered table-hover table-sm text-center align-middle small mb-0 bg-white">
                <thead class="table-danger">
                    <tr>
                        <th rowspan="2" style="width:45px;">#</th>
                        <th rowspan="2" style="width:110px;">藥品代碼</th>
                        <th rowspan="2" class="text-start" style="min-width:220px;">管制藥針劑名稱</th>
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

        if (focusTarget?.date && focusTarget?.inv) {
            const nextEl = container.querySelector(
                `.amp-sap-input[data-date="${CSS.escape(focusTarget.date)}"][data-inv="${CSS.escape(focusTarget.inv)}"]`
            );
            if (nextEl) {
                nextEl.focus();
                nextEl.select?.();
            }
        }
    }

    function applyDraftSapValue(inp) {
        const dayStr = inp.getAttribute('data-date');
        const invCode = inp.getAttribute('data-inv');
        const invUpper = String(invCode || '').trim().toUpperCase();
        const rawVal = String(inp.value ?? '').trim();
        const sapQty = rawVal === '' ? null : Number(rawVal);

        if (sapQty !== null && isNaN(sapQty)) {
            return { ok: false, message: '請輸入有效數字' };
        }

        const key = `${dayStr}__${invUpper}`;
        const prev = ampDailyMap.get(key);
        const prevQty = prev ? prev.sap_qty : null;
        if (prevQty !== sapQty) {
            ampDailyMap.set(key, {
                sap_qty: sapQty,
                updated_by_name: window.currentUser?.name || window.currentUser?.empId || '',
                updated_at: new Date().toISOString()
            });
            dirtySapKeys.add(key);
            updateSaveBtnState();
        }
        return { ok: true, key, dayStr, invUpper, sapQty };
    }

    async function persistDirtySapRecords(showToast = true) {
        if (isAmpSaving) return;
        if (!dirtySapKeys.size || !currentAmpReport) {
            if (showToast) {
                await Swal.fire({ icon: 'info', title: '沒有待儲存的 SAP 變更', timer: 1000, showConfirmButton: false });
            }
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

                await API.post('saveAmpPreSapDaily', {
                    station: '住院藥局',
                    work_date: dayStr,
                    inv_code: invUpper,
                    actual_qty: actualQty,
                    sap_qty: sapQty,
                    operator_id: window.currentUser?.empId || '',
                    operator_name: window.currentUser?.name || ''
                });
                dirtySapKeys.delete(key);
            }

            updateSaveBtnState();
            const sVal = document.getElementById('ctrlAmpStartDate')?.value || getTaipeiDayBeforeYesterdayStr();
            const eVal = document.getElementById('ctrlAmpEndDate')?.value || getTaipeiYesterdayStr();
            currentAmpReport = await collectAmpReport(sVal, eVal, '住院藥局', false);
            renderAmpTable();

            if (showToast) {
                await Swal.fire({ icon: 'success', title: '已儲存 SAP 數量', timer: 1100, showConfirmButton: false });
            }
        } catch (err) {
            await Swal.fire('儲存失敗', err.message || '無法儲存 SAP 數量', 'error');
        } finally {
            isAmpSaving = false;
        }
    }

    function bindAmpTableEvents() {
        const container = document.getElementById('ctrlAmpPreSapContainer');
        if (!container) return;

        container.querySelectorAll('.amp-sap-input').forEach(inp => {
            inp.addEventListener('change', async () => {
                const res = applyDraftSapValue(inp);
                if (!res.ok) {
                    await Swal.fire('格式錯誤', res.message, 'warning');
                    return;
                }
                const sVal = document.getElementById('ctrlAmpStartDate')?.value || getTaipeiDayBeforeYesterdayStr();
                const eVal = document.getElementById('ctrlAmpEndDate')?.value || getTaipeiYesterdayStr();
                currentAmpReport = await collectAmpReport(sVal, eVal, '住院藥局', true);
                renderAmpTable();
            });

            inp.addEventListener('keydown', async (e) => {
                if (e.key !== 'Enter') return;
                e.preventDefault();

                const res = applyDraftSapValue(inp);
                if (!res.ok) {
                    await Swal.fire('格式錯誤', res.message, 'warning');
                    return;
                }

                const dayStr = inp.getAttribute('data-date');
                const sameDayInputs = Array.from(
                    container.querySelectorAll(`.amp-sap-input[data-date="${CSS.escape(dayStr)}"]`)
                );
                const curIdx = sameDayInputs.indexOf(inp);
                const nextInp = curIdx >= 0 && curIdx + 1 < sameDayInputs.length
                    ? sameDayInputs[curIdx + 1]
                    : null;

                const focusTarget = nextInp
                    ? { date: nextInp.getAttribute('data-date'), inv: nextInp.getAttribute('data-inv') }
                    : null;

                const sVal = document.getElementById('ctrlAmpStartDate')?.value || getTaipeiDayBeforeYesterdayStr();
                const eVal = document.getElementById('ctrlAmpEndDate')?.value || getTaipeiYesterdayStr();
                currentAmpReport = await collectAmpReport(sVal, eVal, '住院藥局', true);
                renderAmpTable(focusTarget);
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

        const history = ampNotesList
            .filter(n => n.inv_code === invUpper)
            .sort((a, b) => String(b.created_at || b.work_date).localeCompare(String(a.created_at || a.work_date)));

        const historyHtml = history.length
            ? history.map(item => `
                <div class="border rounded p-2 mb-2 bg-light">
                    <div class="d-flex justify-content-between small text-muted mb-1">
                        <span><strong>查核日期：</strong>${API.escapeHtml(item.work_date || '-')}</span>
                        <span><strong>藥師：</strong>${API.escapeHtml(item.operator_name || item.operator_id || '-')}｜<strong>建立：</strong>${API.escapeHtml(item.created_at || '')}</span>
                    </div>
                    <div class="text-dark">${API.escapeHtml(item.note_content)}</div>
                </div>
            `).join('')
            : '<div class="text-muted small py-2">尚無歷程註記紀錄</div>';

        const res = await Swal.fire({
            title: `📝 歷程註記｜${API.escapeHtml(invUpper)}`,
            width: 620,
            html: `
                <div class="text-start">
                    <div class="small text-secondary mb-2">${API.escapeHtml(drugName)}</div>
                    <div class="mb-3" style="max-height: 220px; overflow-y: auto;">
                        ${historyHtml}
                    </div>
                    <div class="row g-2 mb-2">
                        <div class="col-sm-6">
                            <label for="swalAmpNoteDate" class="form-label small fw-bold mb-1">查核日期（預設今天）</label>
                            <input type="date" id="swalAmpNoteDate" class="form-control form-control-sm" value="${API.escapeHtml(defaultCheckDate)}">
                        </div>
                        <div class="col-sm-6">
                            <label class="form-label small fw-bold mb-1">藥師</label>
                            <input type="text" class="form-control form-control-sm bg-light" value="${API.escapeHtml(currentPharmacist)}" readonly>
                        </div>
                    </div>
                    <label for="swalAmpNoteText" class="form-label small fw-bold text-danger mb-1">NOTE 內容</label>
                    <textarea id="swalAmpNoteText" class="form-control form-control-sm" rows="3" placeholder="輸入查核說明或註記..."></textarea>
                </div>
            `,
            showCancelButton: true,
            confirmButtonText: '新增註記',
            cancelButtonText: '關閉',
            confirmButtonColor: '#dc3545',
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
            await refreshAmpView(true);
        } catch (err) {
            await Swal.fire('儲存失敗', err.message || '無法新增註記', 'error');
        }
    }

    async function refreshAmpView(keepLocalDrafts = false) {
        if (isAmpLoading) return;
        const sEl = document.getElementById('ctrlAmpStartDate');
        const eEl = document.getElementById('ctrlAmpEndDate');
        const defStart = getTaipeiDayBeforeYesterdayStr();
        const defEnd = getTaipeiYesterdayStr();
        const sVal = sEl?.value || defStart;
        const eVal = eEl?.value || defEnd;

        isAmpLoading = true;
        try {
            currentAmpReport = await collectAmpReport(sVal, eVal, '住院藥局', keepLocalDrafts);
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
        await refreshAmpView(false);
    };

    document.addEventListener('DOMContentLoaded', () => {
        document.getElementById('ctrlAmpSearchBtn')?.addEventListener('click', () => refreshAmpView(false));
        document.getElementById('ctrlAmpSaveAllBtn')?.addEventListener('click', () => persistDirtySapRecords(true));
        document.getElementById('ctrlAmpKeyword')?.addEventListener('input', () => renderAmpTable());

        ['ctrlAmpStartDate', 'ctrlAmpEndDate'].forEach(id => {
            document.getElementById(id)?.addEventListener('change', () => {
                dirtySapKeys.clear();
                refreshAmpView(false);
            });
        });

        document.getElementById('ctrlAmpDefaultPrevTwoBtn')?.addEventListener('click', async () => {
            const defStart = getTaipeiDayBeforeYesterdayStr();
            const defEnd = getTaipeiYesterdayStr();
            const sEl = document.getElementById('ctrlAmpStartDate');
            const eEl = document.getElementById('ctrlAmpEndDate');
            if (sEl) sEl.value = defStart;
            if (eEl) eEl.value = defEnd;
            dirtySapKeys.clear();
            await refreshAmpView(false);
        });

        document.getElementById('ctrlAmpWeekBtn')?.addEventListener('click', async () => {
            const yesterday = getTaipeiYesterdayStr();
            const yMs = parseDateToUtcMs(yesterday);
            const startStr = formatUtcMsToDateStr(yMs - 6 * 86400 * 1000);
            const sEl = document.getElementById('ctrlAmpStartDate');
            const eEl = document.getElementById('ctrlAmpEndDate');
            if (sEl) sEl.value = startStr;
            if (eEl) eEl.value = yesterday;
            dirtySapKeys.clear();
            await refreshAmpView(false);
        });
    });
})();
