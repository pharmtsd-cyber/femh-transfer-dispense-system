// js/abnormal_list.js
(function () {
    let isAbnormalLoading = false;
    let isAbnormalActionBusy = false;
    let cachedHandovers = [];
    let cachedAbnormalTx = [];
    let selectedHoIds = new Set();
    let selectedTxIds = new Set();

    // 保存紀錄進入「已處理」前的原始狀態與原始理由（未加註尾碼）
    const originalHoStateMap = new Map();
    const originalTxStateMap = new Map();

    const AUDIT_TAG_REGEX = /\s*（【已處理｜操作人：[^】]*｜時間：[^】]*】）\s*/g;

    function escapeJsSingleQuote(val) {
        return String(val ?? '')
            .replace(/\\/g, '\\\\')
            .replace(/'/g, "\\'");
    }

    function getCurrentStationName() {
        return (
            window.currentUser?.station ||
            document.getElementById('stationSelect')?.value ||
            ''
        ).trim();
    }

    function getOperatorInfo() {
        const empId = String(window.currentUser?.empId || window.currentUser?.user_id || '').trim();
        const name = String(window.currentUser?.name || '').trim() || empId || '系統操作';
        return {
            empId,
            name,
            display: empId ? `${name} (${empId})` : name
        };
    }

    function nowTaipeiStr() {
        return new Date(Date.now() + 8 * 3600 * 1000)
            .toISOString()
            .replace('T', ' ')
            .substring(0, 19);
    }

    function toTaipeiStr(raw) {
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
        const m = s.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})/);
        if (m) return `${m[1]} ${m[2]}`;
        return s.replace('T', ' ').substring(0, 19);
    }

    function parseFilterBoundary(val, isEnd = false) {
        const raw = String(val || '').trim();
        if (!raw) return '';
        const clean = raw.replace('T', ' ');
        if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
            return isEnd ? `${clean} 23:59:59` : `${clean} 00:00:00`;
        }
        if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(clean)) {
            return isEnd ? `${clean}:59` : `${clean}:00`;
        }
        return clean.substring(0, 19);
    }

    function isInTimeRange(tpTime, startBound, endBound) {
        if (!startBound && !endBound) return true;
        const ts = toTaipeiStr(tpTime);
        if (!ts) return false;
        if (startBound && ts < startBound) return false;
        if (endBound && ts > endBound) return false;
        return true;
    }

    function stripAuditSuffix(reasonText) {
        return String(reasonText || '').replace(AUDIT_TAG_REGEX, '').trim();
    }

    function appendAuditSuffix(baseReason, extraNote = '') {
        const cleanBase = stripAuditSuffix(baseReason);
        const cleanExtra = stripAuditSuffix(extraNote);
        const merged = [cleanBase, cleanExtra].filter(Boolean).join('；') || '已確認處理';
        const op = getOperatorInfo();
        const opTime = nowTaipeiStr();
        return `${merged}（【已處理｜操作人：${op.display}｜時間：${opTime}】）`;
    }

    function hasAuditSuffix(reasonText) {
        return AUDIT_TAG_REGEX.test(String(reasonText || ''));
    }

    function extractHandoverAbnormalItem(ho) {
        if (!ho || String(ho.check_status || '').trim() === '已作廢') return null;

        const directReason = String(
            ho.abnormal_handover_reason ||
            ho.abnormal_reason ||
            ho.handover_abnormal_reason ||
            ''
        ).trim();

        const diffItems = [];
        const snapReasons = [];
        let snapProcessed = false;

        if (Array.isArray(ho.snapshot)) {
            ho.snapshot.forEach(s => {
                if (!s) return;
                const theo = Number(s.theoretical_qty ?? s.current_balance ?? 0);
                const act = (s.actual_qty !== undefined && s.actual_qty !== null && s.actual_qty !== '')
                    ? Number(s.actual_qty)
                    : theo;
                const inv = String(s.inv_code || '').trim();
                const rsn = String(s.abnormal_reason || '').trim();
                if (String(s.abnormal_processed || '').trim() === '1' || hasAuditSuffix(rsn)) {
                    snapProcessed = true;
                }
                if (act !== theo) {
                    const diff = act - theo;
                    diffItems.push(`${inv}（理論 ${theo} / 實交 ${act}，差 ${diff > 0 ? '+' + diff : diff}）`);
                }
                if (rsn) {
                    snapReasons.push(`${inv}：${rsn}`);
                }
            });
        }

        if (!directReason && !diffItems.length && !snapReasons.length && !snapProcessed) {
            return null;
        }

        const parts = [];
        if (directReason) parts.push(directReason);
        if (diffItems.length) parts.push(`差異品項：${diffItems.join('、')}`);
        if (!directReason && snapReasons.length) parts.push(snapReasons.join('；'));

        const rawReason = parts.join('｜');
        const processed =
            String(ho.abnormal_processed || '').trim() === '1' ||
            hasAuditSuffix(rawReason) ||
            snapProcessed;

        const origStatus = String(ho.check_status || '').trim() || '待核對';
        const displayStatus = processed ? '已處理' : '異常';

        return {
            id: ho.id,
            rawHo: ho,
            timeStr: toTaipeiTimeStr(ho.locked_end || ho.completed_at || ho.created_at),
            shiftType: String(ho.shift_type || '').trim() || '-',
            origStatus,
            handoverName: String(ho.handover_name || ho.handover_emp_id || '-').trim(),
            receiverName: String(ho.receiver_name || ho.receiver_emp_id || '-').trim(),
            reasonText: rawReason,
            cleanReasonText: stripAuditSuffix(rawReason),
            processed,
            displayStatus
        };
    }

    function belongsToStation(tx, station) {
        if (!station) return true;
        const st = String(tx.station || '').trim();
        const outD = String(tx.out_dept || '').trim();
        const inD = String(tx.in_dept || '').trim();
        if (String(tx.record_category || '').trim() === '調撥') {
            return outD === station || inD === station || st === station;
        }
        return st === station;
    }

    function getTxDisplayStatus(tx) {
        const rev = String(tx?.review_status || '').trim();
        if (rev === '已覆核' || hasAuditSuffix(tx?.review_reason)) return '已處理';
        return '異常';
    }

    function matchesStatusFilter(displayStatus, filterVal) {
        if (!filterVal || filterVal === '全部') return true;
        return displayStatus === filterVal;
    }

    function updateSelectedLabels() {
        const hoLbl = document.getElementById('abnSelectedHoCountLabel');
        const txLbl = document.getElementById('abnSelectedTxCountLabel');
        if (hoLbl) hoLbl.textContent = `已選 ${selectedHoIds.size} 筆`;
        if (txLbl) txLbl.textContent = `已選 ${selectedTxIds.size} 筆`;
    }

    function renderAbnormalLists() {
        const hoBody = document.getElementById('abnHandoverListBody');
        const txBody = document.getElementById('abnTxListBody');
        const hoBadge = document.getElementById('abnHandoverCountBadge');
        const txBadge = document.getElementById('abnTxCountBadge');
        if (!hoBody || !txBody) return;

        const statusFilter = String(document.getElementById('abnStatusFilter')?.value || '異常').trim();
        const startBound = parseFilterBoundary(document.getElementById('abnStartDateTime')?.value, false);
        const endBound = parseFilterBoundary(document.getElementById('abnEndDateTime')?.value, true);
        const kw = String(document.getElementById('abnKeywordInput')?.value || '').trim().toUpperCase();

        const filteredHo = (cachedHandovers || [])
            .map(extractHandoverAbnormalItem)
            .filter(Boolean)
            .filter(item => {
                if (!matchesStatusFilter(item.displayStatus, statusFilter)) return false;
                if (!isInTimeRange(item.timeStr, startBound, endBound)) return false;
                if (!kw) return true;
                return `${item.id} ${item.shiftType} ${item.displayStatus} ${item.origStatus} ${item.handoverName} ${item.receiverName} ${item.reasonText}`
                    .toUpperCase()
                    .includes(kw);
            })
            .sort((a, b) => String(b.timeStr || '').localeCompare(String(a.timeStr || '')));

        const filteredTx = (cachedAbnormalTx || [])
            .map(tx => ({
                tx,
                displayStatus: getTxDisplayStatus(tx)
            }))
            .filter(({ tx, displayStatus }) => {
                if (!matchesStatusFilter(displayStatus, statusFilter)) return false;
                if (!isInTimeRange(tx.created_at, startBound, endBound)) return false;
                if (!kw) return true;
                return `${tx.inv_code || ''} ${tx.price_code || ''} ${tx.drug_name || ''} ${tx.action_type || ''} ${displayStatus} ${tx.review_reason || ''} ${tx.operator_name || ''} ${tx.reviewed_by_name || ''}`
                    .toUpperCase()
                    .includes(kw);
            })
            .sort((a, b) => toTaipeiStr(b.tx.created_at).localeCompare(toTaipeiStr(a.tx.created_at)));

        if (hoBadge) hoBadge.textContent = `${filteredHo.length} 筆`;
        if (txBadge) txBadge.textContent = `${filteredTx.length} 筆`;

        if (!filteredHo.length) {
            hoBody.innerHTML = '<tr><td colspan="6" class="text-muted py-4">目前條件下無交接班異常紀錄</td></tr>';
        } else {
            hoBody.innerHTML = filteredHo.map(item => {
                const safeId = escapeJsSingleQuote(item.id);
                const checked = selectedHoIds.has(String(item.id)) ? 'checked' : '';
                const statusBadge = item.processed
                    ? `<span class="badge bg-success">已處理</span><div class="text-muted" style="font-size:0.72rem;">原:${API.escapeHtml(item.origStatus)}</div>`
                    : `<span class="badge bg-warning text-dark">異常</span><div class="text-muted" style="font-size:0.72rem;">${API.escapeHtml(item.origStatus)}</div>`;

                return `
                    <tr>
                        <td>
                            <input type="checkbox" class="form-check-input abn-ho-chk" data-id="${API.escapeHtml(String(item.id))}" ${checked}>
                        </td>
                        <td class="font-monospace small text-nowrap">${API.escapeHtml(item.timeStr || '-')}</td>
                        <td>
                            <span class="badge bg-dark">${API.escapeHtml(item.shiftType)}</span>
                            <div class="mt-1">${statusBadge}</div>
                        </td>
                        <td class="small">
                            <div>交：<strong>${API.escapeHtml(item.handoverName)}</strong></div>
                            <div>接：<strong>${API.escapeHtml(item.receiverName)}</strong></div>
                        </td>
                        <td class="text-start small ${item.processed ? 'text-dark' : 'text-danger fw-bold'}">${API.escapeHtml(item.reasonText)}</td>
                        <td class="text-nowrap">
                            <div class="d-flex flex-column gap-1">
                                <button type="button" class="btn btn-sm btn-success py-0 px-1 fw-bold" onclick="window.operateAbnormalHandover('${safeId}')">操作</button>
                                <button type="button" class="btn btn-sm btn-outline-warning text-dark py-0 px-1 fw-bold" onclick="window.undoAbnormalHandover('${safeId}')">復原</button>
                                <button type="button" class="btn btn-sm btn-outline-primary py-0 px-1" onclick="openHandoverDetailById('${safeId}')">詳細</button>
                            </div>
                        </td>
                    </tr>
                `;
            }).join('');
        }

        if (!filteredTx.length) {
            txBody.innerHTML = '<tr><td colspan="6" class="text-muted py-4">目前條件下無管制藥異常紀錄</td></tr>';
        } else {
            txBody.innerHTML = filteredTx.map(({ tx, displayStatus }) => {
                const tp = toTaipeiStr(tx.created_at);
                const qtyNum = Number(tx.quantity ?? 0);
                const isProcessed = displayStatus === '已處理';
                const reason = String(tx.review_reason || '').trim() || '（未填寫原因）';
                const reviewer = String(tx.reviewed_by_name || tx.reviewed_by_id || '').trim();
                const revAt = toTaipeiStr(tx.reviewed_at || '');
                const safeId = escapeJsSingleQuote(tx.id);
                const checked = selectedTxIds.has(Number(tx.id)) ? 'checked' : '';
                const statusBadge = isProcessed
                    ? '<span class="badge bg-success mb-1">已處理</span>'
                    : '<span class="badge bg-warning text-dark mb-1">異常</span>';

                return `
                    <tr>
                        <td>
                            <input type="checkbox" class="form-check-input abn-tx-chk" data-id="${API.escapeHtml(String(tx.id))}" ${checked}>
                        </td>
                        <td class="font-monospace small text-nowrap">${API.escapeHtml(tp || '-')}</td>
                        <td class="text-start small">
                            <div class="fw-bold font-monospace">${API.escapeHtml(tx.inv_code || '')} <span class="text-danger">${API.escapeHtml(tx.action_type || '')}</span></div>
                            <div>${API.escapeHtml(tx.drug_name || '')}</div>
                        </td>
                        <td class="fw-bold text-nowrap ${qtyNum < 0 ? 'text-danger' : 'text-success'}">${API.escapeHtml(String(qtyNum))}</td>
                        <td class="text-start small">
                            <div>${statusBadge}</div>
                            <div class="${isProcessed ? 'text-dark' : 'text-danger fw-bold'}">${API.escapeHtml(reason)}</div>
                            ${(reviewer || revAt) ? `<div class="text-muted" style="font-size:0.75rem;">覆核：${API.escapeHtml(reviewer || '-')} (${API.escapeHtml(revAt || '-')})</div>` : ''}
                        </td>
                        <td class="text-nowrap">
                            <div class="d-flex flex-column gap-1">
                                <button type="button" class="btn btn-sm btn-success py-0 px-1 fw-bold" onclick="window.operateAbnormalTx('${safeId}')">操作</button>
                                <button type="button" class="btn btn-sm btn-outline-warning text-dark py-0 px-1 fw-bold" onclick="window.undoAbnormalTx('${safeId}')">復原</button>
                                <button type="button" class="btn btn-sm btn-outline-danger py-0 px-1" onclick="window.switchTab?.('ctrl-history')">覆核頁</button>
                            </div>
                        </td>
                    </tr>
                `;
            }).join('');
        }

        hoBody.querySelectorAll('.abn-ho-chk').forEach(chk => {
            chk.addEventListener('change', () => {
                const id = String(chk.getAttribute('data-id') || '');
                if (!id) return;
                if (chk.checked) selectedHoIds.add(id);
                else selectedHoIds.delete(id);
                updateSelectedLabels();
            });
        });

        txBody.querySelectorAll('.abn-tx-chk').forEach(chk => {
            chk.addEventListener('change', () => {
                const id = Number(chk.getAttribute('data-id'));
                if (!id) return;
                if (chk.checked) selectedTxIds.add(id);
                else selectedTxIds.delete(id);
                updateSelectedLabels();
            });
        });

        updateSelectedLabels();
    }

    async function persistHandoverSingleState(hoItem, nextProcessed, nextReasonText) {
        const ho = hoItem.rawHo;
        const op = getOperatorInfo();
        const station = String(ho.station || getCurrentStationName() || '').trim();
        const fromEmpId = String(ho.handover_emp_id || op.empId || '').trim();
        const toEmpId = String(ho.receiver_emp_id || '').trim();

        const updatedSnap = Array.isArray(ho.snapshot)
            ? ho.snapshot.map(s => {
                if (!s) return s;
                const theo = Number(s.theoretical_qty ?? s.current_balance ?? 0);
                const act = (s.actual_qty !== undefined && s.actual_qty !== null && s.actual_qty !== '')
                    ? Number(s.actual_qty)
                    : theo;
                const hasDiff = act !== theo || String(s.abnormal_reason || '').trim() !== '';
                return hasDiff
                    ? {
                        ...s,
                        abnormal_processed: nextProcessed ? '1' : '0',
                        abnormal_reason: nextReasonText
                    }
                    : s;
            })
            : [];

        if (String(ho.check_status || '').trim() === '待核對' && fromEmpId) {
            await API.post('upsertPendingHandover', {
                id: ho.id,
                station,
                shift_type: ho.shift_type || '開門班',
                handover_emp_id: fromEmpId,
                receiver_emp_id: toEmpId,
                remark: ho.remark || '',
                abnormal_handover_reason: nextReasonText,
                period_start: toTaipeiStr(ho.period_start || ho.created_at),
                locked_end: toTaipeiStr(ho.locked_end || ho.created_at),
                snapshot: updatedSnap
            });
        }

        ho.abnormal_handover_reason = nextReasonText;
        ho.abnormal_processed = nextProcessed ? '1' : '0';
        ho.snapshot = updatedSnap;
    }

    async function applyHandoverAction(hoItems, mode, extraNote = '') {
        if (isAbnormalActionBusy || !Array.isArray(hoItems) || !hoItems.length) return;
        isAbnormalActionBusy = true;

        try {
            for (const item of hoItems) {
                const key = String(item.id);
                if (mode === 'operate') {
                    if (!originalHoStateMap.has(key)) {
                        originalHoStateMap.set(key, {
                            checkStatus: item.origStatus,
                            reason: stripAuditSuffix(item.reasonText)
                        });
                    }
                    const orig = originalHoStateMap.get(key);
                    const annotatedReason = appendAuditSuffix(orig.reason, extraNote);
                    await persistHandoverSingleState(item, true, annotatedReason);
                } else {
                    const orig = originalHoStateMap.get(key);
                    const restoredReason = orig ? orig.reason : stripAuditSuffix(item.reasonText);
                    originalHoStateMap.delete(key);
                    await persistHandoverSingleState(item, false, restoredReason);
                }
            }

            selectedHoIds.clear();
            renderAbnormalLists();
            await Swal.fire({
                icon: 'success',
                title: mode === 'operate' ? '已完成操作與加註' : '已復原為原始交接班狀態',
                timer: 1100,
                showConfirmButton: false
            });
        } catch (err) {
            await Swal.fire('處理失敗', err.message || '無法更新交接班異常', 'error');
        } finally {
            isAbnormalActionBusy = false;
        }
    }

    window.operateAbnormalHandover = async function (hoId) {
        const rawHo = cachedHandovers.find(h => String(h.id) === String(hoId));
        const item = extractHandoverAbnormalItem(rawHo);
        if (!item) return;
        const extraNote = String(document.getElementById('abnBatchHoNoteInput')?.value || '').trim();
        await applyHandoverAction([item], 'operate', extraNote);
    };

    window.undoAbnormalHandover = async function (hoId) {
        const rawHo = cachedHandovers.find(h => String(h.id) === String(hoId));
        const item = extractHandoverAbnormalItem(rawHo);
        if (!item) return;
        await applyHandoverAction([item], 'undo', '');
    };

    async function applyTxAction(txList, mode, extraNote = '') {
        if (isAbnormalActionBusy || !Array.isArray(txList) || !txList.length) return;
        isAbnormalActionBusy = true;
        const op = getOperatorInfo();

        try {
            for (const tx of txList) {
                const txId = Number(tx.id);
                const curStatus = String(tx.review_status || '').trim() || '異常';
                const curReason = String(tx.review_reason || '').trim();

                if (mode === 'operate') {
                    if (!originalTxStateMap.has(txId)) {
                        originalTxStateMap.set(txId, {
                            status: curStatus === '已覆核' ? '異常' : curStatus,
                            reason: stripAuditSuffix(curReason)
                        });
                    }
                    const orig = originalTxStateMap.get(txId);
                    const annotatedReason = appendAuditSuffix(orig.reason, extraNote);
                    await API.post('updateCtrlReviewStatus', {
                        ids: [txId],
                        review_status: '已覆核',
                        review_reason: annotatedReason,
                        station: getCurrentStationName(),
                        operator_id: op.empId,
                        operator_name: op.name
                    });
                } else {
                    const orig = originalTxStateMap.get(txId);
                    const restoredStatus = orig?.status || '異常';
                    const restoredReason = orig ? orig.reason : stripAuditSuffix(curReason);
                    originalTxStateMap.delete(txId);

                    await API.post('updateCtrlReviewStatus', {
                        ids: [txId],
                        review_status: restoredStatus,
                        review_reason: restoredReason,
                        station: getCurrentStationName(),
                        operator_id: op.empId,
                        operator_name: op.name
                    });
                }
            }

            selectedTxIds.clear();
            await fetchAndRenderAbnormalList();
            await window.refreshHandoverReviewBanner?.();
            await Swal.fire({
                icon: 'success',
                title: mode === 'operate' ? '已完成覆核操作與加註' : '已復原為原始狀態',
                timer: 1100,
                showConfirmButton: false
            });
        } catch (err) {
            await Swal.fire('處理失敗', err.message || '無法更新管制藥異常', 'error');
        } finally {
            isAbnormalActionBusy = false;
        }
    }

    window.operateAbnormalTx = async function (txId) {
        const tx = cachedAbnormalTx.find(r => String(r.id) === String(txId));
        if (!tx) return;
        const extraNote = String(document.getElementById('abnBatchTxNoteInput')?.value || '').trim();
        await applyTxAction([tx], 'operate', extraNote);
    };

    window.undoAbnormalTx = async function (txId) {
        const tx = cachedAbnormalTx.find(r => String(r.id) === String(txId));
        if (!tx) return;
        await applyTxAction([tx], 'undo', '');
    };

    async function fetchAndRenderAbnormalList() {
        if (isAbnormalLoading) return;
        const station = getCurrentStationName();
        const stBadge = document.getElementById('abnStationBadge');
        if (stBadge) stBadge.textContent = station ? `📍 ${station}` : '';

        const startVal = String(document.getElementById('abnStartDateTime')?.value || '').trim();
        const endVal = String(document.getElementById('abnEndDateTime')?.value || '').trim();
        const startBound = parseFilterBoundary(startVal, false);
        const endBound = parseFilterBoundary(endVal, true);

        if (startBound && endBound && endBound < startBound) {
            await Swal.fire('時間區間錯誤', '結束時間不可早於開始時間', 'warning');
            return;
        }

        isAbnormalLoading = true;
        try {
            const txParams = {
                category: '全部',
                isCtrl: '1'
            };
            if (startBound) txParams.startDate = startBound.substring(0, 10);
            if (endBound) txParams.endDate = endBound.substring(0, 10);

            const [hoRes, txRes] = await Promise.all([
                station ? API.get('getHandovers', { station }).catch(() => []) : Promise.resolve([]),
                API.get('getTransactions', txParams).catch(() => [])
            ]);

            cachedHandovers = Array.isArray(hoRes) ? hoRes : [];
            cachedAbnormalTx = (Array.isArray(txRes) ? txRes : []).filter(tx => {
                if (!tx || tx.record_status === '已作廢') return false;
                if (!belongsToStation(tx, station)) return false;
                const rev = String(tx.review_status || '').trim();
                return rev === '異常' || originalTxStateMap.has(Number(tx.id)) || hasAuditSuffix(tx.review_reason);
            });

            renderAbnormalLists();
        } catch (err) {
            await Swal.fire('載入失敗', err.message || '無法取得異常清單資料', 'error');
        } finally {
            isAbnormalLoading = false;
        }
    }

    window.initAbnormalListView = async function () {
        const sEl = document.getElementById('abnStartDateTime');
        const eEl = document.getElementById('abnEndDateTime');
        const stEl = document.getElementById('abnStatusFilter');
        if (sEl) sEl.value = '';
        if (eEl) eEl.value = '';
        if (stEl) stEl.value = '異常';
        selectedHoIds.clear();
        selectedTxIds.clear();
        await fetchAndRenderAbnormalList();
    };

    document.addEventListener('DOMContentLoaded', () => {
        document.getElementById('abnSearchBtn')?.addEventListener('click', fetchAndRenderAbnormalList);
        document.getElementById('abnClearTimeBtn')?.addEventListener('click', async () => {
            const sEl = document.getElementById('abnStartDateTime');
            const eEl = document.getElementById('abnEndDateTime');
            if (sEl) sEl.value = '';
            if (eEl) eEl.value = '';
            await fetchAndRenderAbnormalList();
        });

        ['abnStatusFilter', 'abnStartDateTime', 'abnEndDateTime'].forEach(id => {
            document.getElementById(id)?.addEventListener('change', renderAbnormalLists);
        });
        document.getElementById('abnKeywordInput')?.addEventListener('input', renderAbnormalLists);

        // 左半：交接班異常全選／全取／批次操作／批次復原
        document.getElementById('abnSelectAllHoBtn')?.addEventListener('click', () => {
            document.querySelectorAll('#abnHandoverListBody .abn-ho-chk').forEach(chk => {
                chk.checked = true;
                const id = String(chk.getAttribute('data-id') || '');
                if (id) selectedHoIds.add(id);
            });
            updateSelectedLabels();
        });

        document.getElementById('abnDeselectAllHoBtn')?.addEventListener('click', () => {
            document.querySelectorAll('#abnHandoverListBody .abn-ho-chk').forEach(chk => {
                chk.checked = false;
            });
            selectedHoIds.clear();
            updateSelectedLabels();
        });

        document.getElementById('abnBatchOpHoBtn')?.addEventListener('click', async () => {
            if (!selectedHoIds.size) {
                await Swal.fire('請先勾選紀錄', '請先勾選要操作的交接班異常紀錄', 'warning');
                return;
            }
            const targets = cachedHandovers
                .filter(h => selectedHoIds.has(String(h.id)))
                .map(extractHandoverAbnormalItem)
                .filter(Boolean);
            const extraNote = String(document.getElementById('abnBatchHoNoteInput')?.value || '').trim();
            await applyHandoverAction(targets, 'operate', extraNote);
        });

        document.getElementById('abnBatchUndoHoBtn')?.addEventListener('click', async () => {
            if (!selectedHoIds.size) {
                await Swal.fire('請先勾選紀錄', '請先勾選要復原的交接班異常紀錄', 'warning');
                return;
            }
            const targets = cachedHandovers
                .filter(h => selectedHoIds.has(String(h.id)))
                .map(extractHandoverAbnormalItem)
                .filter(Boolean);
            await applyHandoverAction(targets, 'undo', '');
        });

        // 右半：管制藥異常全選／全取／批次操作／批次復原
        document.getElementById('abnSelectAllTxBtn')?.addEventListener('click', () => {
            document.querySelectorAll('#abnTxListBody .abn-tx-chk').forEach(chk => {
                chk.checked = true;
                const id = Number(chk.getAttribute('data-id'));
                if (id) selectedTxIds.add(id);
            });
            updateSelectedLabels();
        });

        document.getElementById('abnDeselectAllTxBtn')?.addEventListener('click', () => {
            document.querySelectorAll('#abnTxListBody .abn-tx-chk').forEach(chk => {
                chk.checked = false;
            });
            selectedTxIds.clear();
            updateSelectedLabels();
        });

        document.getElementById('abnBatchOpTxBtn')?.addEventListener('click', async () => {
            if (!selectedTxIds.size) {
                await Swal.fire('請先勾選紀錄', '請先勾選要操作的管制藥異常紀錄', 'warning');
                return;
            }
            const targets = cachedAbnormalTx.filter(tx => selectedTxIds.has(Number(tx.id)));
            const extraNote = String(document.getElementById('abnBatchTxNoteInput')?.value || '').trim();
            await applyTxAction(targets, 'operate', extraNote);
        });

        document.getElementById('abnBatchUndoTxBtn')?.addEventListener('click', async () => {
            if (!selectedTxIds.size) {
                await Swal.fire('請先勾選紀錄', '請先勾選要復原的管制藥異常紀錄', 'warning');
                return;
            }
            const targets = cachedAbnormalTx.filter(tx => selectedTxIds.has(Number(tx.id)));
            await applyTxAction(targets, 'undo', '');
        });
    });
})();
