// js/abnormal_list.js
(function () {
    let isAbnormalLoading = false;
    let isAbnormalActionBusy = false;
    let cachedHandovers = [];
    let cachedAbnormalTx = [];
    let selectedTxIds = new Set();

    // 紀錄變為完成狀態前的前一個狀態與原因（txId -> { status, reason }，以及 hoId -> { status, reason }）
    const prevTxStateMap = new Map();
    const prevHoStateMap = new Map();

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

    // 交接班異常（左半部）：狀態為「已完成」／「取消已完成」
    function stripCompletedAuditSuffix(reasonText) {
        return String(reasonText || '')
            .replace(/\s*（已完成｜處理人：[^）]*）\s*/g, '')
            .trim();
    }

    function buildCompletedReasonWithAudit(baseReason, extraNote = '') {
        const cleanBase = stripCompletedAuditSuffix(baseReason);
        const cleanExtra = stripCompletedAuditSuffix(extraNote);
        const mergedReason = [cleanBase, cleanExtra].filter(Boolean).join('；') || '已確認處理';
        const op = getOperatorInfo();
        const procTime = nowTaipeiStr();
        return `${mergedReason}（已完成｜處理人：${op.display}｜處理時間：${procTime}）`;
    }

    function isHandoverAbnormalDone(statusText, reasonText = '') {
        const st = String(statusText || '').trim();
        if (st === '已完成') return true;
        return /（已完成｜處理人：/.test(String(reasonText || ''));
    }

    // 調劑管制藥 LOG 異常（右半部）：狀態為「已覆核」／「取消已覆核」
    function stripApprovedAuditSuffix(reasonText) {
        return String(reasonText || '')
            .replace(/\s*（已覆核｜處理人：[^）]*）\s*/g, '')
            .trim();
    }

    function buildApprovedReasonWithAudit(baseReason, extraNote = '') {
        const cleanBase = stripApprovedAuditSuffix(baseReason);
        const cleanExtra = stripApprovedAuditSuffix(extraNote);
        const mergedReason = [cleanBase, cleanExtra].filter(Boolean).join('；') || '已確認處理';
        const op = getOperatorInfo();
        const procTime = nowTaipeiStr();
        return `${mergedReason}（已覆核｜處理人：${op.display}｜處理時間：${procTime}）`;
    }

    function isTxAbnormalApproved(statusText, reasonText = '') {
        const st = String(statusText || '').trim();
        if (st === '已覆核') return true;
        return /（已覆核｜處理人：/.test(String(reasonText || ''));
    }

    function extractHandoverReasonAndStatus(ho) {
        if (!ho || String(ho.check_status || '').trim() === '已作廢') return null;

        const directReason = String(
            ho.abnormal_handover_reason ||
            ho.abnormal_reason ||
            ho.handover_abnormal_reason ||
            ''
        ).trim();

        const diffItems = [];
        const snapReasons = [];
        let snapDone = false;

        if (Array.isArray(ho.snapshot)) {
            ho.snapshot.forEach(s => {
                if (!s) return;
                const theo = Number(s.theoretical_qty ?? s.current_balance ?? 0);
                const act = (s.actual_qty !== undefined && s.actual_qty !== null && s.actual_qty !== '')
                    ? Number(s.actual_qty)
                    : theo;
                const inv = String(s.inv_code || '').trim();
                const rsn = String(s.abnormal_reason || '').trim();
                if (String(s.abnormal_status || '').trim() === '已完成') {
                    snapDone = true;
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

        if (!directReason && !diffItems.length && !snapReasons.length && !snapDone) {
            return null;
        }

        const parts = [];
        if (directReason) parts.push(directReason);
        if (diffItems.length) parts.push(`差異品項：${diffItems.join('、')}`);
        if (!directReason && snapReasons.length) parts.push(snapReasons.join('；'));

        const fullReason = parts.join('｜');
        const done = isHandoverAbnormalDone(ho.abnormal_review_status, fullReason) || snapDone;

        return {
            id: ho.id,
            rawHo: ho,
            timeStr: toTaipeiTimeStr(ho.locked_end || ho.completed_at || ho.created_at),
            shiftType: String(ho.shift_type || '').trim() || '-',
            checkStatus: String(ho.check_status || '').trim() || '-',
            handoverName: String(ho.handover_name || ho.handover_emp_id || '-').trim(),
            receiverName: String(ho.receiver_name || ho.receiver_emp_id || '-').trim(),
            reasonText: fullReason,
            cleanReasonText: stripCompletedAuditSuffix(fullReason),
            abnormalStatus: done ? '已完成' : '異常'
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

    function getTxCurrentAbnormalStatus(tx) {
        const rev = String(tx?.review_status || '').trim();
        if (rev === '已覆核') return '已覆核';
        if (rev === '異常') return '異常';
        return isTxAbnormalApproved(rev, tx?.review_reason) ? '已覆核' : '異常';
    }

    function updateSelectedTxLabel() {
        const lbl = document.getElementById('abnSelectedTxCountLabel');
        if (lbl) lbl.textContent = `已選 ${selectedTxIds.size} 筆 LOG`;
    }

    function matchesStatusFilter(itemStatus, filterValue) {
        if (!filterValue || filterValue === '全部') return true;
        if (filterValue === '已完成') {
            return itemStatus === '已完成' || itemStatus === '已覆核';
        }
        return itemStatus === filterValue;
    }

    function renderAbnormalLists() {
        const hoBody = document.getElementById('abnHandoverListBody');
        const txBody = document.getElementById('abnTxListBody');
        const hoBadge = document.getElementById('abnHandoverCountBadge');
        const txBadge = document.getElementById('abnTxCountBadge');
        if (!hoBody || !txBody) return;

        const statusFilter = String(document.getElementById('abnStatusFilter')?.value || '全部').trim();
        const startBound = parseFilterBoundary(document.getElementById('abnStartDateTime')?.value, false);
        const endBound = parseFilterBoundary(document.getElementById('abnEndDateTime')?.value, true);
        const kw = String(document.getElementById('abnKeywordInput')?.value || '').trim().toUpperCase();

        const filteredHo = (cachedHandovers || [])
            .map(extractHandoverReasonAndStatus)
            .filter(Boolean)
            .filter(item => {
                if (!matchesStatusFilter(item.abnormalStatus, statusFilter)) return false;
                if (!isInTimeRange(item.timeStr, startBound, endBound)) return false;
                if (!kw) return true;
                return `${item.id} ${item.shiftType} ${item.abnormalStatus} ${item.handoverName} ${item.receiverName} ${item.reasonText}`
                    .toUpperCase()
                    .includes(kw);
            })
            .sort((a, b) => String(b.timeStr || '').localeCompare(String(a.timeStr || '')));

        const filteredTx = (cachedAbnormalTx || [])
            .map(tx => ({
                tx,
                abnStatus: getTxCurrentAbnormalStatus(tx)
            }))
            .filter(({ tx, abnStatus }) => {
                if (!matchesStatusFilter(abnStatus, statusFilter)) return false;
                if (!isInTimeRange(tx.created_at, startBound, endBound)) return false;
                if (!kw) return true;
                return `${tx.inv_code || ''} ${tx.price_code || ''} ${tx.drug_name || ''} ${tx.action_type || ''} ${abnStatus} ${tx.review_reason || ''} ${tx.operator_name || ''} ${tx.reviewed_by_name || ''}`
                    .toUpperCase()
                    .includes(kw);
            })
            .sort((a, b) => toTaipeiStr(b.tx.created_at).localeCompare(toTaipeiStr(a.tx.created_at)));

        if (hoBadge) hoBadge.textContent = `${filteredHo.length} 筆`;
        if (txBadge) txBadge.textContent = `${filteredTx.length} 筆`;

        if (!filteredHo.length) {
            hoBody.innerHTML = '<tr><td colspan="5" class="text-muted py-4">目前條件下無交接班異常紀錄</td></tr>';
        } else {
            hoBody.innerHTML = filteredHo.map(item => {
                const safeId = escapeJsSingleQuote(item.id);
                const isDone = item.abnormalStatus === '已完成';
                const statusBadge = isDone
                    ? '<span class="badge bg-success">已完成</span>'
                    : '<span class="badge bg-warning text-dark">異常</span>';

                const actionBtn = isDone
                    ? `<button type="button" class="btn btn-sm btn-outline-warning text-dark py-0 px-1 fw-bold" onclick="window.revertAbnormalHandover('${safeId}')">取消已完成</button>`
                    : `<button type="button" class="btn btn-sm btn-success py-0 px-1 fw-bold" onclick="window.approveAbnormalHandover('${safeId}')">已完成</button>`;

                return `
                    <tr>
                        <td class="font-monospace small text-nowrap">${API.escapeHtml(item.timeStr || '-')}</td>
                        <td>
                            <span class="badge bg-dark">${API.escapeHtml(item.shiftType)}</span>
                            <div class="mt-1">${statusBadge}</div>
                        </td>
                        <td class="small">
                            <div>交：<strong>${API.escapeHtml(item.handoverName)}</strong></div>
                            <div>接：<strong>${API.escapeHtml(item.receiverName)}</strong></div>
                        </td>
                        <td class="text-start small ${isDone ? 'text-dark' : 'text-danger fw-bold'}">${API.escapeHtml(item.reasonText)}</td>
                        <td class="text-nowrap">
                            <div class="d-flex flex-column gap-1">
                                ${actionBtn}
                                <button type="button" class="btn btn-sm btn-outline-primary py-0 px-1" onclick="openHandoverDetailById('${safeId}')">明細</button>
                            </div>
                        </td>
                    </tr>
                `;
            }).join('');
        }

        if (!filteredTx.length) {
            txBody.innerHTML = '<tr><td colspan="6" class="text-muted py-4">目前條件下無調劑管制藥 LOG 異常紀錄</td></tr>';
        } else {
            txBody.innerHTML = filteredTx.map(({ tx, abnStatus }) => {
                const tp = toTaipeiStr(tx.created_at);
                const qtyNum = Number(tx.quantity ?? 0);
                const isApproved = abnStatus === '已覆核';
                const reason = String(tx.review_reason || '').trim() || '（未填寫原因）';
                const reviewer = String(tx.reviewed_by_name || tx.reviewed_by_id || '').trim();
                const revAt = toTaipeiStr(tx.reviewed_at || '');
                const safeId = escapeJsSingleQuote(tx.id);
                const checked = selectedTxIds.has(Number(tx.id)) ? 'checked' : '';

                const statusBadge = isApproved
                    ? '<span class="badge bg-success mb-1">已覆核</span>'
                    : '<span class="badge bg-warning text-dark mb-1">異常</span>';

                const actionBtn = isApproved
                    ? `<button type="button" class="btn btn-sm btn-outline-warning text-dark py-0 px-1 fw-bold" onclick="window.revertAbnormalTx('${safeId}')">取消已覆核</button>`
                    : `<button type="button" class="btn btn-sm btn-success py-0 px-1 fw-bold" onclick="window.approveAbnormalTx('${safeId}')">已覆核</button>`;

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
                            <div class="${isApproved ? 'text-dark' : 'text-danger fw-bold'}">${API.escapeHtml(reason)}</div>
                            ${(reviewer || revAt) ? `<div class="text-muted" style="font-size:0.75rem;">覆核：${API.escapeHtml(reviewer || '-')} (${API.escapeHtml(revAt || '-')})</div>` : ''}
                        </td>
                        <td class="text-nowrap">
                            <div class="d-flex flex-column gap-1">
                                ${actionBtn}
                                <button type="button" class="btn btn-sm btn-outline-danger py-0 px-1" onclick="window.switchTab?.('ctrl-history')">覆核頁</button>
                            </div>
                        </td>
                    </tr>
                `;
            }).join('');
        }

        txBody.querySelectorAll('.abn-tx-chk').forEach(chk => {
            chk.addEventListener('change', () => {
                const id = Number(chk.getAttribute('data-id'));
                if (chk.checked) selectedTxIds.add(id);
                else selectedTxIds.delete(id);
                updateSelectedTxLabel();
            });
        });
        updateSelectedTxLabel();
    }

    async function applyTxReviewChange(txList, targetStatus, extraNote = '') {
        if (isAbnormalActionBusy || !Array.isArray(txList) || !txList.length) return;
        isAbnormalActionBusy = true;
        const op = getOperatorInfo();

        try {
            for (const tx of txList) {
                const txId = Number(tx.id);
                const curStatus = getTxCurrentAbnormalStatus(tx);
                const curReason = String(tx.review_reason || '').trim();

                if (targetStatus === '已覆核') {
                    if (!prevTxStateMap.has(txId)) {
                        prevTxStateMap.set(txId, {
                            status: curStatus || '異常',
                            reason: curReason
                        });
                    }
                    const annotatedReason = buildApprovedReasonWithAudit(curReason, extraNote);
                    await API.post('updateCtrlReviewStatus', {
                        ids: [txId],
                        review_status: '已覆核',
                        review_reason: annotatedReason,
                        station: getCurrentStationName(),
                        operator_id: op.empId,
                        operator_name: op.name
                    });
                } else {
                    const prev = prevTxStateMap.get(txId);
                    const restoredStatus = (prev && prev.status && prev.status !== '已覆核') ? prev.status : '異常';
                    const restoredReason = prev
                        ? stripApprovedAuditSuffix(prev.reason)
                        : stripApprovedAuditSuffix(curReason);
                    prevTxStateMap.delete(txId);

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
                title: targetStatus === '已覆核' ? '已標記為已覆核並加註處理資訊' : '已取消已覆核並恢復前一個狀態',
                timer: 1200,
                showConfirmButton: false
            });
        } catch (err) {
            await Swal.fire('更新失敗', err.message || '無法更新異常狀態', 'error');
        } finally {
            isAbnormalActionBusy = false;
        }
    }

    window.approveAbnormalTx = async function (txId) {
        const tx = cachedAbnormalTx.find(r => String(r.id) === String(txId));
        if (!tx) return;
        const batchNote = String(document.getElementById('abnBatchNoteInput')?.value || '').trim();
        await applyTxReviewChange([tx], '已覆核', batchNote);
    };

    window.revertAbnormalTx = async function (txId) {
        const tx = cachedAbnormalTx.find(r => String(r.id) === String(txId));
        if (!tx) return;
        await applyTxReviewChange([tx], '恢復前狀態', '');
    };

    async function persistHandoverAbnormalChange(hoItem, nextDone, nextReasonText) {
        const ho = hoItem.rawHo;
        const station = String(ho.station || getCurrentStationName() || '').trim();
        const fromEmpId = String(ho.handover_emp_id || getOperatorInfo().empId || '').trim();
        const toEmpId = String(ho.receiver_emp_id || '').trim();

        const updatedSnap = Array.isArray(ho.snapshot)
            ? ho.snapshot.map(s => {
                if (!s) return s;
                const theo = Number(s.theoretical_qty ?? s.current_balance ?? 0);
                const act = (s.actual_qty !== undefined && s.actual_qty !== null && s.actual_qty !== '')
                    ? Number(s.actual_qty)
                    : theo;
                const hasItemDiff = act !== theo || String(s.abnormal_reason || '').trim() !== '';
                return hasItemDiff
                    ? {
                        ...s,
                        abnormal_status: nextDone ? '已完成' : '異常',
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
        ho.abnormal_review_status = nextDone ? '已完成' : '異常';
        ho.snapshot = updatedSnap;
    }

    window.approveAbnormalHandover = async function (hoId) {
        if (isAbnormalActionBusy) return;
        const rawHo = cachedHandovers.find(h => String(h.id) === String(hoId));
        const parsed = extractHandoverReasonAndStatus(rawHo);
        if (!parsed) return;

        isAbnormalActionBusy = true;
        try {
            const key = String(parsed.id);
            if (!prevHoStateMap.has(key)) {
                prevHoStateMap.set(key, {
                    status: parsed.abnormalStatus || '異常',
                    reason: parsed.reasonText || ''
                });
            }
            const extraNote = String(document.getElementById('abnBatchNoteInput')?.value || '').trim();
            const annotatedReason = buildCompletedReasonWithAudit(parsed.reasonText, extraNote);
            await persistHandoverAbnormalChange(parsed, true, annotatedReason);
            renderAbnormalLists();
            await Swal.fire({
                icon: 'success',
                title: '交接班異常已標記為已完成',
                timer: 1200,
                showConfirmButton: false
            });
        } catch (err) {
            await Swal.fire('更新失敗', err.message || '無法更新交接班異常狀態', 'error');
        } finally {
            isAbnormalActionBusy = false;
        }
    };

    window.revertAbnormalHandover = async function (hoId) {
        if (isAbnormalActionBusy) return;
        const rawHo = cachedHandovers.find(h => String(h.id) === String(hoId));
        const parsed = extractHandoverReasonAndStatus(rawHo);
        if (!parsed) return;

        isAbnormalActionBusy = true;
        try {
            const key = String(parsed.id);
            const prev = prevHoStateMap.get(key);
            const restoredReason = prev
                ? stripCompletedAuditSuffix(prev.reason)
                : stripCompletedAuditSuffix(parsed.reasonText);
            prevHoStateMap.delete(key);

            await persistHandoverAbnormalChange(parsed, false, restoredReason);
            renderAbnormalLists();
            await Swal.fire({
                icon: 'success',
                title: '已取消已完成並恢復前一個狀態',
                timer: 1200,
                showConfirmButton: false
            });
        } catch (err) {
            await Swal.fire('還原失敗', err.message || '無法恢復交接班異常狀態', 'error');
        } finally {
            isAbnormalActionBusy = false;
        }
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
                return rev === '異常' || prevTxStateMap.has(Number(tx.id)) || isTxAbnormalApproved(rev, tx.review_reason);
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
        if (stEl && !stEl.value) stEl.value = '全部';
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

        document.getElementById('abnSelectAllTxBtn')?.addEventListener('click', () => {
            document.querySelectorAll('#abnTxListBody .abn-tx-chk').forEach(chk => {
                chk.checked = true;
                selectedTxIds.add(Number(chk.getAttribute('data-id')));
            });
            updateSelectedTxLabel();
        });

        document.getElementById('abnDeselectAllTxBtn')?.addEventListener('click', () => {
            document.querySelectorAll('#abnTxListBody .abn-tx-chk').forEach(chk => {
                chk.checked = false;
            });
            selectedTxIds.clear();
            updateSelectedTxLabel();
        });

        document.getElementById('abnBatchApproveTxBtn')?.addEventListener('click', async () => {
            if (!selectedTxIds.size) {
                await Swal.fire('請先勾選紀錄', '請先勾選要標記已覆核的 LOG 紀錄', 'warning');
                return;
            }
            const targets = cachedAbnormalTx.filter(tx => selectedTxIds.has(Number(tx.id)));
            const extraNote = String(document.getElementById('abnBatchNoteInput')?.value || '').trim();
            await applyTxReviewChange(targets, '已覆核', extraNote);
        });

        document.getElementById('abnBatchRevertTxBtn')?.addEventListener('click', async () => {
            if (!selectedTxIds.size) {
                await Swal.fire('請先勾選紀錄', '請先勾選要取消已覆核的 LOG 紀錄', 'warning');
                return;
            }
            const targets = cachedAbnormalTx.filter(tx => selectedTxIds.has(Number(tx.id)));
            await applyTxReviewChange(targets, '恢復前狀態', '');
        });
    });
})();
