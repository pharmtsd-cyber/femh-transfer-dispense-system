// js/abnormal_list.js
(function () {
    let isAbnormalLoading = false;
    let isAbnormalActionBusy = false;
    let cachedHandovers = [];
    let cachedAbnormalTx = [];

    // 完整保存原始紀錄快照（狀態、原始理由、原本覆核人與覆核時間），按「復原」時原汁原味還原
    const originalHoSnapshotMap = new Map();
    const originalTxSnapshotMap = new Map();

    const ABN_NOTE_TAG_REGEX = /\s*\[異常處理：([^\]]+)\]\s*$/g;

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

    function stripAbnormalListTag(text) {
        return String(text || '').replace(ABN_NOTE_TAG_REGEX, '').trim();
    }

    function appendAbnormalListTag(baseText, label) {
        const clean = stripAbnormalListTag(baseText);
        const op = getOperatorInfo();
        const ts = nowTaipeiStr();
        return `${clean ? clean + ' ' : ''}[異常處理：${label}｜${op.display}｜${ts}]`;
    }

    function hasAbnormalListTag(text) {
        return /\[異常處理：[^\]]+\]/.test(String(text || ''));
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
        const isDone =
            String(ho.abnormal_review_status || '').trim() === '已完成' ||
            String(ho.check_status || '').trim() === '已完成' ||
            snapDone ||
            hasAbnormalListTag(fullReason);

        return {
            id: ho.id,
            rawHo: ho,
            timeStr: toTaipeiStr(ho.locked_end || ho.completed_at || ho.created_at),
            shiftType: String(ho.shift_type || '').trim() || '-',
            checkStatus: String(ho.check_status || '').trim() || '-',
            handoverName: String(ho.handover_name || ho.handover_emp_id || '-').trim(),
            receiverName: String(ho.receiver_name || ho.receiver_emp_id || '-').trim(),
            reasonText: fullReason,
            isDone,
            statusLabel: isDone ? '已完成' : '異常'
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

    function getTxStatusLabel(tx) {
        const rev = String(tx?.review_status || '').trim();
        if (rev === '已覆核') return '已覆核';
        if (rev === '異常') return '異常';
        return hasAbnormalListTag(tx?.review_reason) ? '已覆核' : '異常';
    }

    function matchesStatusFilter(statusLabel, filterVal) {
        if (!filterVal || filterVal === '全部') return true;
        if (filterVal === '已完成') {
            return statusLabel === '已完成' || statusLabel === '已覆核';
        }
        return statusLabel === filterVal;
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
                if (!matchesStatusFilter(item.statusLabel, statusFilter)) return false;
                if (!isInTimeRange(item.timeStr, startBound, endBound)) return false;
                if (!kw) return true;
                return `${item.id} ${item.shiftType} ${item.statusLabel} ${item.checkStatus} ${item.handoverName} ${item.receiverName} ${item.reasonText}`
                    .toUpperCase()
                    .includes(kw);
            })
            .sort((a, b) => String(b.timeStr || '').localeCompare(String(a.timeStr || '')));

        const filteredTx = (cachedAbnormalTx || [])
            .map(tx => ({
                tx,
                statusLabel: getTxStatusLabel(tx)
            }))
            .filter(({ tx, statusLabel }) => {
                if (!matchesStatusFilter(statusLabel, statusFilter)) return false;
                if (!isInTimeRange(tx.created_at, startBound, endBound)) return false;
                if (!kw) return true;
                return `${tx.inv_code || ''} ${tx.price_code || ''} ${tx.drug_name || ''} ${tx.action_type || ''} ${statusLabel} ${tx.review_reason || ''} ${tx.operator_name || ''} ${tx.reviewed_by_name || ''}`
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
                const badgeCls = item.isDone ? 'bg-success' : 'bg-warning text-dark';
                const canRestore = originalHoSnapshotMap.has(String(item.id)) || hasAbnormalListTag(item.reasonText);

                return `
                    <tr>
                        <td class="font-monospace small text-nowrap">${API.escapeHtml(item.timeStr || '-')}</td>
                        <td>
                            <span class="badge bg-dark">${API.escapeHtml(item.shiftType)}</span>
                            <div class="mt-1"><span class="badge ${badgeCls}">${API.escapeHtml(item.statusLabel)}</span></div>
                        </td>
                        <td class="small">
                            <div>交：<strong>${API.escapeHtml(item.handoverName)}</strong></div>
                            <div>接：<strong>${API.escapeHtml(item.receiverName)}</strong></div>
                        </td>
                        <td class="text-start small ${item.isDone ? 'text-dark' : 'text-danger fw-bold'}">${API.escapeHtml(item.reasonText)}</td>
                        <td class="text-nowrap">
                            <div class="d-flex flex-column gap-1">
                                <button type="button" class="btn btn-sm btn-success py-0 px-2 fw-bold" onclick="window.completeAbnormalHandover('${safeId}')">✅ 已完成</button>
                                ${canRestore ? `<button type="button" class="btn btn-sm btn-outline-warning text-dark py-0 px-2 fw-bold" onclick="window.restoreAbnormalHandover('${safeId}')">復原</button>` : ''}
                                <button type="button" class="btn btn-sm btn-outline-primary py-0 px-2" onclick="openHandoverDetailById('${safeId}')">詳細</button>
                            </div>
                        </td>
                    </tr>
                `;
            }).join('');
        }

        if (!filteredTx.length) {
            txBody.innerHTML = '<tr><td colspan="5" class="text-muted py-4">目前條件下無管制藥異常紀錄</td></tr>';
        } else {
            txBody.innerHTML = filteredTx.map(({ tx, statusLabel }) => {
                const tp = toTaipeiStr(tx.created_at);
                const qtyNum = Number(tx.quantity ?? 0);
                const isApproved = statusLabel === '已覆核';
                const reason = String(tx.review_reason || '').trim() || '（未填寫原因）';
                const reviewer = String(tx.reviewed_by_name || tx.reviewed_by_id || '').trim();
                const revAt = toTaipeiStr(tx.reviewed_at || '');
                const safeId = escapeJsSingleQuote(tx.id);
                const canRestore = originalTxSnapshotMap.has(Number(tx.id)) || hasAbnormalListTag(reason);

                return `
                    <tr>
                        <td class="font-monospace small text-nowrap">${API.escapeHtml(tp || '-')}</td>
                        <td class="text-start small">
                            <div class="fw-bold font-monospace">${API.escapeHtml(tx.inv_code || '')} <span class="text-danger">${API.escapeHtml(tx.action_type || '')}</span></div>
                            <div>${API.escapeHtml(tx.drug_name || '')}</div>
                        </td>
                        <td class="fw-bold text-nowrap ${qtyNum < 0 ? 'text-danger' : 'text-success'}">${API.escapeHtml(String(qtyNum))}</td>
                        <td class="text-start small">
                            <div><span class="badge ${isApproved ? 'bg-success' : 'bg-warning text-dark'} mb-1">${API.escapeHtml(statusLabel)}</span></div>
                            <div class="${isApproved ? 'text-dark' : 'text-danger fw-bold'}">${API.escapeHtml(reason)}</div>
                            ${(reviewer || revAt) ? `<div class="text-muted" style="font-size:0.75rem;">覆核：${API.escapeHtml(reviewer || '-')} (${API.escapeHtml(revAt || '-')})</div>` : ''}
                        </td>
                        <td class="text-nowrap">
                            <div class="d-flex flex-column gap-1">
                                <button type="button" class="btn btn-sm btn-success py-0 px-2 fw-bold" onclick="window.approveAbnormalTxItem('${safeId}')">✅ 已覆核</button>
                                ${canRestore ? `<button type="button" class="btn btn-sm btn-outline-warning text-dark py-0 px-2 fw-bold" onclick="window.restoreAbnormalTxItem('${safeId}')">復原</button>` : ''}
                                <button type="button" class="btn btn-sm btn-outline-danger py-0 px-2" onclick="window.switchTab?.('ctrl-history')">覆核頁</button>
                            </div>
                        </td>
                    </tr>
                `;
            }).join('');
        }
    }

    async function saveHandoverItemState(hoItem, nextDone, nextReasonText) {
        const ho = hoItem.rawHo;
        const station = String(ho.station || getCurrentStationName() || '').trim();
        const op = getOperatorInfo();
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

    window.completeAbnormalHandover = async function (hoId) {
        if (isAbnormalActionBusy) return;
        const rawHo = cachedHandovers.find(h => String(h.id) === String(hoId));
        const item = extractHandoverAbnormalItem(rawHo);
        if (!item) return;

        isAbnormalActionBusy = true;
        try {
            const key = String(item.id);
            if (!originalHoSnapshotMap.has(key)) {
                originalHoSnapshotMap.set(key, {
                    isDone: item.isDone,
                    reasonText: stripAbnormalListTag(item.reasonText)
                });
            }
            const orig = originalHoSnapshotMap.get(key);
            const nextReason = appendAbnormalListTag(orig.reasonText, '已完成');
            await saveHandoverItemState(item, true, nextReason);
            renderAbnormalLists();
            await Swal.fire({
                icon: 'success',
                title: '已標記交接班異常為已完成',
                timer: 1100,
                showConfirmButton: false
            });
        } catch (err) {
            await Swal.fire('更新失敗', err.message || '無法更新交接班異常', 'error');
        } finally {
            isAbnormalActionBusy = false;
        }
    };

    window.restoreAbnormalHandover = async function (hoId) {
        if (isAbnormalActionBusy) return;
        const rawHo = cachedHandovers.find(h => String(h.id) === String(hoId));
        const item = extractHandoverAbnormalItem(rawHo);
        if (!item) return;

        isAbnormalActionBusy = true;
        try {
            const key = String(item.id);
            const orig = originalHoSnapshotMap.get(key);
            const restoredReason = orig ? orig.reasonText : stripAbnormalListTag(item.reasonText);
            const restoredDone = orig ? Boolean(orig.isDone) : false;
            originalHoSnapshotMap.delete(key);

            await saveHandoverItemState(item, restoredDone, restoredReason);
            renderAbnormalLists();
            await Swal.fire({
                icon: 'success',
                title: '已復原為原始交接班註記狀態',
                timer: 1100,
                showConfirmButton: false
            });
        } catch (err) {
            await Swal.fire('復原失敗', err.message || '無法復原交接班異常', 'error');
        } finally {
            isAbnormalActionBusy = false;
        }
    };

    window.approveAbnormalTxItem = async function (txId) {
        if (isAbnormalActionBusy) return;
        const tx = cachedAbnormalTx.find(r => String(r.id) === String(txId));
        if (!tx) return;

        isAbnormalActionBusy = true;
        const op = getOperatorInfo();
        try {
            const numericId = Number(tx.id);
            const curReason = String(tx.review_reason || '').trim();
            const curStatus = String(tx.review_status || '').trim() || '異常';

            if (!originalTxSnapshotMap.has(numericId)) {
                originalTxSnapshotMap.set(numericId, {
                    review_status: curStatus,
                    review_reason: stripAbnormalListTag(curReason),
                    reviewed_by_id: tx.reviewed_by_id || '',
                    reviewed_by_name: tx.reviewed_by_name || '',
                    reviewed_at: tx.reviewed_at || ''
                });
            }

            const orig = originalTxSnapshotMap.get(numericId);
            const nextReason = appendAbnormalListTag(orig.reasonText ?? orig.review_reason, '已覆核');

            await API.post('updateCtrlReviewStatus', {
                ids: [numericId],
                review_status: '已覆核',
                review_reason: nextReason,
                station: getCurrentStationName(),
                operator_id: op.empId,
                operator_name: op.name
            });

            await fetchAndRenderAbnormalList();
            await window.refreshHandoverReviewBanner?.();
            await Swal.fire({
                icon: 'success',
                title: '已完成覆核',
                timer: 1100,
                showConfirmButton: false
            });
        } catch (err) {
            await Swal.fire('覆核失敗', err.message || '無法更新覆核狀態', 'error');
        } finally {
            isAbnormalActionBusy = false;
        }
    };

    window.restoreAbnormalTxItem = async function (txId) {
        if (isAbnormalActionBusy) return;
        const tx = cachedAbnormalTx.find(r => String(r.id) === String(txId));
        if (!tx) return;

        isAbnormalActionBusy = true;
        const op = getOperatorInfo();
        try {
            const numericId = Number(tx.id);
            const orig = originalTxSnapshotMap.get(numericId);
            const restoredStatus = orig?.review_status || '異常';
            const restoredReason = orig ? orig.review_reason : stripAbnormalListTag(tx.review_reason);
            originalTxSnapshotMap.delete(numericId);

            await API.post('updateCtrlReviewStatus', {
                ids: [numericId],
                review_status: restoredStatus,
                review_reason: restoredReason,
                station: getCurrentStationName(),
                operator_id: op.empId,
                operator_name: op.name
            });

            await fetchAndRenderAbnormalList();
            await window.refreshHandoverReviewBanner?.();
            await Swal.fire({
                icon: 'success',
                title: '已復原為原始註記資訊',
                timer: 1100,
                showConfirmButton: false
            });
        } catch (err) {
            await Swal.fire('復原失敗', err.message || '無法復原原始狀態', 'error');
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
                return rev === '異常' || originalTxSnapshotMap.has(Number(tx.id)) || hasAbnormalListTag(tx.review_reason);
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
    });
})();
