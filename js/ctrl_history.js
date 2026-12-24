// js/ctrl_history.js
(function () {
    let ctrlHistMode = 'shift'; // 'shift' (交班模式) | 'review' (項目模式) | 'list' (時間模式)
    let ctrlHistRowsCache = [];
    let shiftCalcRowsCache = [];
    let selectedCtrlHistIds = new Set();
    let overridePeriodBounds = null;
    let isBatchReviewBusy = false;
    let selectedFilterDrug = null;
    let drugDropdownActiveIdx = -1;
    let shiftAbnormalReasonMap = {}; // invUpper -> reason
    let onlyShowWithDetailsInShift = false;

    function compareDrugCode(a, b) {
        const codeA = String(a?.inv_code || a?.drug_code || a?.price_code || '').trim().toUpperCase();
        const codeB = String(b?.inv_code || b?.drug_code || b?.price_code || '').trim().toUpperCase();
        return codeA.localeCompare(codeB, undefined, { numeric: true, sensitivity: 'base' });
    }

    function escapeJsSingleQuote(val) {
        return String(val ?? '')
            .replace(/\\/g, '\\\\')
            .replace(/'/g, "\\'");
    }

    function getTodayDateStr() {
        return new Date(Date.now() + 8 * 3600 * 1000).toISOString().split('T')[0];
    }

    function getCurrentStationName() {
        return (window.currentUser?.station || document.getElementById('stationSelect')?.value || '').trim();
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

    function getTaipeiNowDateTimeLocalStr() {
        return new Date(Date.now() + 8 * 3600 * 1000).toISOString().substring(0, 19);
    }

    function formatToDateTimeLocal(tpStr) {
        const clean = toTaipeiStr(tpStr);
        if (!clean) return '';
        if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) return `${clean}T00:00:00`;
        return clean.replace(' ', 'T').substring(0, 19);
    }

    function parseFromDateTimeLocal(val, isEnd = false) {
        const raw = String(val || '').trim();
        if (!raw) return '';
        const normalized = raw.replace('T', ' ');
        if (/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
            return isEnd ? `${normalized} 23:59:59` : `${normalized} 00:00:00`;
        }
        if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(normalized)) {
            return isEnd ? `${normalized}:59` : `${normalized}:00`;
        }
        return normalized.substring(0, 19);
    }

    function getHandoverDerivedBounds(opts = {}) {
        const handoverId = opts.handoverId || '';
        if (opts.startStr && opts.endStr) {
            const s = toTaipeiStr(opts.startStr);
            const e = toTaipeiStr(opts.endStr);
            return {
                handoverId,
                startStr: s,
                endStr: e,
                startDate: s.substring(0, 10),
                endDate: e.substring(0, 10)
            };
        }

        const list = Array.isArray(window.handoverList) ? window.handoverList : [];
        const validSorted = list
            .filter(r => r && String(r.check_status || '').trim() !== '已作廢')
            .sort((a, b) => {
                const ta = toTaipeiStr(a.locked_end || a.created_at || '');
                const tb = toTaipeiStr(b.locked_end || b.created_at || '');
                if (tb !== ta) return tb.localeCompare(ta);
                return String(b.id || '').localeCompare(String(a.id || ''));
            });

        const targetRec = handoverId
            ? validSorted.find(r => String(r.id) === String(handoverId)) || validSorted[0]
            : validSorted[0];

        if (targetRec) {
            const s = toTaipeiStr(targetRec.period_start || targetRec.created_at);
            const e = toTaipeiStr(targetRec.locked_end || targetRec.created_at || toTaipeiStr(getTaipeiNowDateTimeLocalStr()));
            if (s && e) {
                return {
                    handoverId: targetRec.id || handoverId,
                    startStr: s,
                    endStr: e,
                    startDate: s.substring(0, 10),
                    endDate: e.substring(0, 10)
                };
            }
        }

        const completedSorted = list
            .filter(r => r && String(r.check_status || '').trim() === '已完成')
            .sort((a, b) => toTaipeiStr(b.locked_end || b.created_at || '').localeCompare(toTaipeiStr(a.locked_end || a.created_at || '')));

        const today = getTodayDateStr();
        const startStr = completedSorted[0]
            ? toTaipeiStr(completedSorted[0].locked_end || completedSorted[0].created_at)
            : `${today} 00:00:00`;
        const endStr = toTaipeiStr(getTaipeiNowDateTimeLocalStr());

        return {
            handoverId,
            startStr,
            endStr,
            startDate: startStr.substring(0, 10),
            endDate: endStr.substring(0, 10)
        };
    }

    function syncPeriodInputsFromBounds(bounds) {
        if (!bounds) return;
        const sInp = document.getElementById('ctrlHistStartDateTime');
        const eInp = document.getElementById('ctrlHistEndDateTime');
        if (sInp) sInp.value = formatToDateTimeLocal(bounds.startStr);
        if (eInp) eInp.value = formatToDateTimeLocal(bounds.endStr);
    }

    function getActiveFilterBounds() {
        if (overridePeriodBounds?.startStr && overridePeriodBounds?.endStr) {
            return { ...overridePeriodBounds };
        }
        const sInp = document.getElementById('ctrlHistStartDateTime');
        const eInp = document.getElementById('ctrlHistEndDateTime');
        const customStart = parseFromDateTimeLocal(sInp?.value, false);
        const customEnd = parseFromDateTimeLocal(eInp?.value, true);

        if (customStart && customEnd) {
            return {
                handoverId: overridePeriodBounds?.handoverId || '',
                startStr: customStart,
                endStr: customEnd,
                startDate: customStart.substring(0, 10),
                endDate: customEnd.substring(0, 10)
            };
        }
        return getHandoverDerivedBounds();
    }

    function isVoidRow(r) {
        return r.record_status === '已作廢';
    }

    function isPiReturnRow(r) {
        return String(r?.action_type || '').trim() === '管針調還';
    }

    function isReturnRecord(r) {
        return String(r?.action_type || '').includes('退藥') || Number(r?.quantity) > 0;
    }

    function getOrderNoText(r) {
        const val = isReturnRecord(r)
            ? (r.return_no || r.prescribe_no || '')
            : (r.prescribe_no || r.return_no || '');
        return String(val || '').trim() || '-';
    }

    function compareOrderNoAsc(a, b) {
        const noA = getOrderNoText(a);
        const noB = getOrderNoText(b);
        if (noA === '-' && noB === '-') return 0;
        if (noA === '-') return 1;
        if (noB === '-') return -1;
        return noA.localeCompare(noB, undefined, { numeric: true, sensitivity: 'base' });
    }

    function getPatientNoText(r) {
        return String(r.patient_no || '').trim() || '-';
    }

    function normalizeDateStr(raw) {
        const s = String(raw || '').trim();
        if (!s) return '';
        const mDash = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
        if (mDash) return `${mDash[1]}-${mDash[2].padStart(2, '0')}-${mDash[3].padStart(2, '0')}`;
        const mCompact = s.match(/^(\d{4})(\d{2})(\d{2})/);
        if (mCompact) return `${mCompact[1]}-${mCompact[2]}-${mCompact[3]}`;
        return '';
    }

    function isValidCalendarDate(yStr, mStr, dStr) {
        const y = Number(yStr);
        const m = Number(mStr);
        const d = Number(dStr);
        if (y < 1990 || y > 2099 || m < 1 || m > 12 || d < 1 || d > 31) return false;
        const dt = new Date(Date.UTC(y, m - 1, d));
        return dt.getUTCFullYear() === y && (dt.getUTCMonth() + 1) === m && dt.getUTCDate() === d;
    }

    function extractPrescriptionDateFromRow(r) {
        const direct = normalizeDateStr(r?.prescribe_date);
        if (direct) return direct;
        const rawBc = String(r?.raw_barcode || '').trim();
        if (!rawBc) return '';
        const segs = rawBc.split(';').map(x => x.trim());
        for (const seg of segs.slice(1)) {
            const mTs = seg.match(/^S(\d{4})(\d{2})(\d{2})\d{4,}$/i);
            if (mTs && isValidCalendarDate(mTs[1], mTs[2], mTs[3])) return `${mTs[1]}-${mTs[2]}-${mTs[3]}`;
        }
        for (const seg of segs.slice(1)) {
            const mDate = seg.match(/^S(\d{4})(\d{2})(\d{2})$/i);
            if (mDate && isValidCalendarDate(mDate[1], mDate[2], mDate[3])) return `${mDate[1]}-${mDate[2]}-${mDate[3]}`;
        }
        return '';
    }

    function isNonSameDayOpdBarcodeReturn(r) {
        if (getCurrentStationName() !== '門診藥局') return false;
        if (!isReturnRecord(r)) return false;
        const prescDate = extractPrescriptionDateFromRow(r);
        if (!prescDate) return false;
        const execDate = toTaipeiStr(r?.created_at).substring(0, 10) || getTodayDateStr();
        return prescDate !== execDate;
    }

    function getDisplayPrescribeDateText(r) {
        const pDate = extractPrescriptionDateFromRow(r);
        if (pDate) return pDate;
        return toTaipeiStr(r?.created_at).substring(0, 10) || getTodayDateStr() || '-';
    }

    function renderPrescribeDateCellHtml(r) {
        const displayDate = getDisplayPrescribeDateText(r);
        if (!displayDate || displayDate === '-') return '-';
        const pDate = extractPrescriptionDateFromRow(r);
        const execDate = toTaipeiStr(r?.created_at).substring(0, 10) || getTodayDateStr();
        if (pDate && pDate !== execDate) {
            return `<span class="badge bg-info text-dark">${API.escapeHtml(displayDate)}</span>`;
        }
        return API.escapeHtml(displayDate);
    }

    function classifyCtrlCategory(r) {
        if (isPiReturnRow(r)) return '管針調還';
        if (isNonSameDayOpdBarcodeReturn(r)) return '非當日退藥';
        const cat = String(r.record_category || '').trim();
        const act = String(r.action_type || '').trim();
        if (cat === '調撥' || act.includes('調撥')) return '調撥管制藥';
        if (act.includes('退藥') || Number(r.quantity) > 0) return '退藥';
        return '調劑';
    }

    function classifyItemModeSegment(r) {
        if (isPiReturnRow(r)) return '管針調還';
        if (isNonSameDayOpdBarcodeReturn(r)) return '非當日退藥';
        const act = String(r.action_type || '').trim();
        if (act) return act;
        const cat = String(r.record_category || '').trim();
        if (cat === '調撥') return '一般調撥';
        if (Number(r.quantity) > 0) return '退藥';
        return '調劑';
    }

    function getSegmentSortRank(segName, station) {
        const cleanSeg = String(segName || '').trim();
        if (cleanSeg === '管針調還') return -1;
        if (cleanSeg === '藥庫批次調撥') return 0;
        if (cleanSeg === '非當日退藥') return 1;
        if (station === '住院藥局') {
            if (cleanSeg === '藥車過帳') return 98;
            if (cleanSeg === '核發管針') return 99;
        }
        return 10;
    }

    function compareItemModeSegment(a, b, station) {
        const rA = getSegmentSortRank(a, station);
        const rB = getSegmentSortRank(b, station);
        if (rA !== rB) return rA - rB;
        return String(a || '').localeCompare(String(b || ''), 'zh-Hant');
    }

    function belongsToLoginStation(r, station) {
        if (!station) return true;
        const st = String(r.station || '').trim();
        const outD = String(r.out_dept || '').trim();
        const inD = String(r.in_dept || '').trim();
        const cat = String(r.record_category || '').trim();
        const act = String(r.action_type || '').trim();
        if (cat === '調撥' || act.includes('調撥')) {
            return outD === station || inD === station || st === station;
        }
        return st === station;
    }

    // 覆核狀態僅認「已覆核」、「異常」；其餘皆為「待處理」
    function getReviewStatusText(r) {
        if (isVoidRow(r)) return '免覆核';
        const raw = String(r?.review_status ?? '').trim();
        if (raw === '已覆核' || raw === '異常') return raw;
        return '待處理';
    }

    function isCtrlReviewedOrDone(r) {
        if (!r || isVoidRow(r)) return false;
        const st = getReviewStatusText(r);
        return st === '已覆核' || st === '異常';
    }

    function formatReviewerAuditHtml(r) {
        const st = getReviewStatusText(r);
        if (st === '待處理' || st === '免覆核') return '<span class="text-muted">-</span>';
        const opName = String(r?.reviewed_by_name || r?.reviewed_by_id || '').trim();
        const opTime = toTaipeiStr(r?.reviewed_at || '');
        const note = String(r?.review_reason || '').trim();
        return `
            <div class="small fw-bold text-dark">${API.escapeHtml(opName || '-')}</div>
            <div class="font-monospace small text-muted">${API.escapeHtml(opTime || '-')}</div>
            ${note ? `<div class="small text-danger mt-1" style="max-width:160px;margin:0 auto;word-break:break-word;">Note：${API.escapeHtml(note)}</div>` : ''}
        `;
    }

    function formatSapStatusNoteCell(r) {
        const sapSt = String(r?.sap_status || '').trim();
        const st = (sapSt === '已入SAP' || sapSt === '未入SAP') ? sapSt : '待處理';
        const note = String(r?.sap_reason || '').trim();
        const badge = st === '已入SAP'
            ? '<span class="badge bg-success">已入SAP</span>'
            : (st === '未入SAP'
                ? '<span class="badge bg-warning text-dark">未入SAP</span>'
                : '<span class="badge bg-secondary">待處理</span>');
        return `
            <div>${badge}</div>
            ${note ? `<div class="small text-primary mt-1" style="max-width:160px;margin:0 auto;word-break:break-word;">Note：${API.escapeHtml(note)}</div>` : ''}
        `;
    }

    function formatSapUserTimeCell(r) {
        const sapSt = String(r?.sap_status || '').trim();
        if (sapSt !== '已入SAP' && sapSt !== '未入SAP') {
            return '<span class="text-muted">-</span>';
        }
        const opName = String(r?.sap_updated_by_name || r?.sap_updated_by_id || '').trim();
        const opTime = toTaipeiStr(r?.sap_updated_at || '');
        if (!opName && !opTime) return '<span class="text-muted">-</span>';
        return `
            <div class="small fw-bold text-dark">${API.escapeHtml(opName || '-')}</div>
            <div class="font-monospace small text-muted">${API.escapeHtml(opTime || '-')}</div>
        `;
    }

    function formatSignedNum(val) {
        const n = Number(val ?? 0);
        return n > 0 ? `+${n}` : `${n}`;
    }

    function updateSelectedCountUI(totalDetailCount = null) {
        const label = document.getElementById('ctrlHistSelectedCountLabel');
        if (label) label.textContent = `已選 ${selectedCtrlHistIds.size} 筆明細`;

        let totalEl = document.getElementById('ctrlHistTotalDetailCountLabel');
        if (!totalEl && label?.parentElement) {
            totalEl = document.createElement('span');
            totalEl.id = 'ctrlHistTotalDetailCountLabel';
            totalEl.className = 'small fw-bold text-dark ms-2';
            label.insertAdjacentElement('afterend', totalEl);
        }
        if (totalEl) {
            const countVal = totalDetailCount !== null
                ? totalDetailCount
                : filterRows(ctrlHistRowsCache).length;
            totalEl.textContent = `總共${countVal}筆明細`;
        }
    }

    function hideModeSideBadges() {
        const groupBadge = document.getElementById('ctrlHistGroupCountBadge');
        const totalBadge = document.getElementById('ctrlHistTotalBadge');
        if (groupBadge) {
            groupBadge.textContent = '';
            groupBadge.classList.add('hidden');
            groupBadge.style.display = 'none';
        }
        if (totalBadge) {
            totalBadge.textContent = '';
            totalBadge.classList.add('hidden');
            totalBadge.style.display = 'none';
        }
    }

    function ensureExpandCollapseButtons() {
        const deselectBtn = document.getElementById('ctrlHistDeselectAllBtn');
        const parent = deselectBtn?.parentElement;
        if (!parent) return;

        let expandBtn = document.getElementById('ctrlHistExpandAllBtn');
        if (!expandBtn) {
            expandBtn = document.createElement('button');
            expandBtn.type = 'button';
            expandBtn.id = 'ctrlHistExpandAllBtn';
            expandBtn.className = 'btn btn-sm btn-outline-danger';
            expandBtn.textContent = '全展開';
            deselectBtn.insertAdjacentElement('afterend', expandBtn);
        }

        let collapseBtn = document.getElementById('ctrlHistCollapseAllBtn');
        if (!collapseBtn) {
            collapseBtn = document.createElement('button');
            collapseBtn.type = 'button';
            collapseBtn.id = 'ctrlHistCollapseAllBtn';
            collapseBtn.className = 'btn btn-sm btn-outline-secondary';
            collapseBtn.textContent = '全收合';
            expandBtn.insertAdjacentElement('afterend', collapseBtn);
        }

        let hasDetailBtn = document.getElementById('ctrlHistOnlyHasDetailBtn');
        if (!hasDetailBtn) {
            hasDetailBtn = document.createElement('button');
            hasDetailBtn.type = 'button';
            hasDetailBtn.id = 'ctrlHistOnlyHasDetailBtn';
            hasDetailBtn.textContent = '有明細';
            collapseBtn.insertAdjacentElement('afterend', hasDetailBtn);
        }

        if (expandBtn.dataset.boundExpand !== '1') {
            expandBtn.dataset.boundExpand = '1';
            expandBtn.addEventListener('click', () => {
                document.querySelectorAll('.shift-toggle-detail-btn').forEach(btn => {
                    const cnt = parseInt(btn.getAttribute('data-count') || '0', 10);
                    if (cnt <= 0) return;
                    const targetId = btn.getAttribute('data-target-id');
                    const detailTr = targetId ? document.getElementById(targetId) : null;
                    if (detailTr && detailTr.classList.contains('hidden')) {
                        detailTr.classList.remove('hidden');
                        btn.textContent = `收合明細 (${cnt})`;
                    }
                });
            });
        }

        if (collapseBtn.dataset.boundCollapse !== '1') {
            collapseBtn.dataset.boundCollapse = '1';
            collapseBtn.addEventListener('click', () => {
                document.querySelectorAll('.shift-toggle-detail-btn').forEach(btn => {
                    const cnt = parseInt(btn.getAttribute('data-count') || '0', 10);
                    if (cnt <= 0) return;
                    const targetId = btn.getAttribute('data-target-id');
                    const detailTr = targetId ? document.getElementById(targetId) : null;
                    if (detailTr && !detailTr.classList.contains('hidden')) {
                        detailTr.classList.add('hidden');
                        btn.textContent = `展開明細 (${cnt})`;
                    }
                });
            });
        }

        if (hasDetailBtn.dataset.boundHasDetail !== '1') {
            hasDetailBtn.dataset.boundHasDetail = '1';
            hasDetailBtn.addEventListener('click', () => {
                onlyShowWithDetailsInShift = !onlyShowWithDetailsInShift;
                syncModeButtonsLabel();
                renderCtrlHistoryView();
            });
        }

        const isShift = ctrlHistMode === 'shift';
        expandBtn.classList.toggle('hidden', !isShift);
        collapseBtn.classList.toggle('hidden', !isShift);
        hasDetailBtn.classList.toggle('hidden', !isShift);
        hasDetailBtn.className = onlyShowWithDetailsInShift
            ? 'btn btn-sm btn-primary fw-bold'
            : 'btn btn-sm btn-outline-primary';
    }

    function ensureBatchReviewActionControls() {
        const clearBtn = document.getElementById('ctrlHistBatchClearBtn');
        if (!clearBtn) return;

        clearBtn.textContent = '退回待處理';

        let abnBatchBtn = document.getElementById('ctrlHistBatchAbnormalBtn');
        if (!abnBatchBtn && clearBtn.parentElement) {
            abnBatchBtn = document.createElement('button');
            abnBatchBtn.type = 'button';
            abnBatchBtn.id = 'ctrlHistBatchAbnormalBtn';
            abnBatchBtn.className = 'btn btn-sm btn-warning text-dark fw-bold';
            abnBatchBtn.textContent = '標記異常';
            clearBtn.insertAdjacentElement('beforebegin', abnBatchBtn);
        }

        if (abnBatchBtn && abnBatchBtn.dataset.boundBatchAbn !== '1') {
            abnBatchBtn.dataset.boundBatchAbn = '1';
            abnBatchBtn.addEventListener('click', async () => {
                const ids = Array.from(selectedCtrlHistIds);
                if (!ids.length) {
                    await Swal.fire('請先勾選紀錄', '請先勾選要標記異常的紀錄', 'warning');
                    return;
                }
                const defaultNote = String(document.getElementById('ctrlHistBatchReasonInput')?.value || '').trim();
                const ask = await Swal.fire({
                    title: '批次標記異常',
                    html: `
                        <div class="text-start small">
                            <div class="mb-2">已勾選 <strong>${ids.length}</strong> 筆紀錄，請輸入異常 Note：</div>
                            <input type="text" id="swalBatchReviewNoteInput" class="form-control form-control-sm" value="${API.escapeHtml(defaultNote)}" placeholder="請輸入異常原因 Note（必填）">
                        </div>
                    `,
                    showCancelButton: true,
                    confirmButtonText: '確認標記異常',
                    cancelButtonText: '取消',
                    confirmButtonColor: '#f59e0b',
                    preConfirm: () => {
                        const val = String(document.getElementById('swalBatchReviewNoteInput')?.value || '').trim();
                        if (!val) {
                            Swal.showValidationMessage('異常 Note 不可空白');
                            return false;
                        }
                        return val;
                    }
                });
                if (!ask.isConfirmed || !ask.value) return;
                const reasonInp = document.getElementById('ctrlHistBatchReasonInput');
                if (reasonInp) reasonInp.value = ask.value;
                await updateReviewStatus(ids, '異常', ask.value);
                await Swal.fire({ icon: 'success', title: '已標記為異常', timer: 1100, showConfirmButton: false });
            });
        }
    }

    function getCtrlDrugCandidates() {
        const rawList = [
            ...(Array.isArray(window.allCtrlDrugsDB) ? window.allCtrlDrugsDB : []),
            ...(Array.isArray(window.ctrlDrugDB) ? window.ctrlDrugDB : [])
        ];
        const map = new Map();
        rawList.forEach(d => {
            if (!d) return;
            const inv = String(d.inv_code || '').trim().toUpperCase();
            const pc = String(d.price_code || '').trim().toUpperCase();
            const name = String(d.drug_name || '').trim();
            const key = inv || pc || name;
            if (!key) return;
            if (!map.has(key)) {
                map.set(key, {
                    inv_code: String(d.inv_code || '').trim(),
                    price_code: pc,
                    drug_name: name
                });
            }
        });
        return Array.from(map.values()).sort(compareDrugCode);
    }

    function matchesSelectedOrKeywordDrug(r, kwUpper) {
        if (selectedFilterDrug) {
            const targetInv = String(selectedFilterDrug.inv_code || '').trim().toUpperCase();
            const targetPc = String(selectedFilterDrug.price_code || '').trim().toUpperCase();
            const targetName = String(selectedFilterDrug.drug_name || '').trim().toUpperCase();

            const rowInv = String(r.inv_code || '').trim().toUpperCase();
            const rowPc = String(r.price_code || '').trim().toUpperCase();
            const rowName = String(r.drug_name || '').trim().toUpperCase();

            return Boolean(
                (targetInv && rowInv === targetInv) ||
                (targetPc && rowPc === targetPc) ||
                (!targetInv && !targetPc && targetName && rowName.includes(targetName))
            );
        }

        if (!kwUpper) return true;
        const hay = `${r.inv_code || ''} ${r.price_code || ''} ${r.drug_name || ''} ${r.patient_no || ''} ${r.prescribe_no || ''} ${r.return_no || ''} ${r.operator_name || ''} ${r.out_dept || ''} ${r.in_dept || ''} ${r.action_type || ''}`.toUpperCase();
        return hay.includes(kwUpper);
    }

    function filterRows(rows) {
        const station = getCurrentStationName();
        const typeFilter = document.getElementById('ctrlHistTypeFilter')?.value || '全部';
        const kw = String(document.getElementById('ctrlHistKeyword')?.value || '').trim().toUpperCase();
        const revFilter = document.getElementById('ctrlHistReviewStatus')?.value || '全部';

        return (rows || []).filter(r => {
            if (!belongsToLoginStation(r, station)) return false;

            const catLabel = classifyCtrlCategory(r);
            if (typeFilter !== '全部') {
                if (typeFilter === '非當日退藥') {
                    if (!isNonSameDayOpdBarcodeReturn(r)) return false;
                } else if (typeFilter === '退藥') {
                    if (catLabel !== '退藥' && !isNonSameDayOpdBarcodeReturn(r)) return false;
                } else if (catLabel !== typeFilter) {
                    return false;
                }
            }

            if (!matchesSelectedOrKeywordDrug(r, kw)) return false;

            if (revFilter !== '全部') {
                if (isVoidRow(r)) return false;
                const curStatus = getReviewStatusText(r);
                if (revFilter === '待處理') {
                    if (curStatus !== '待處理') return false;
                } else if (revFilter === '已完成') {
                    if (!isCtrlReviewedOrDone(r)) return false;
                } else if (curStatus !== revFilter) {
                    return false;
                }
            }
            return true;
        });
    }

    function renderStatusBadge(r) {
        if (isVoidRow(r)) return '<span class="badge bg-light text-muted border">免覆核（已作廢）</span>';
        const st = getReviewStatusText(r);
        if (st === '已覆核') return '<span class="badge bg-success">已覆核</span>';
        if (st === '異常') {
            const note = String(r?.review_reason || '').trim();
            return `
                <span class="badge bg-warning text-dark">異常</span>
                ${note ? `<div class="small text-danger mt-1" style="max-width:150px;margin:0 auto;word-break:break-word;">Note：${API.escapeHtml(note)}</div>` : ''}
            `;
        }
        return '<span class="badge bg-secondary">待處理</span>';
    }

    function renderRowHtml(r, groupAttr = '') {
        const voided = isVoidRow(r);
        const catLabel = classifyCtrlCategory(r);
        const badgeClass = catLabel === '管針調還'
            ? 'bg-danger'
            : (catLabel === '非當日退藥'
                ? 'bg-info text-dark'
                : (catLabel === '調撥管制藥' ? 'bg-primary' : (catLabel === '退藥' ? 'bg-warning text-dark' : 'bg-danger')));

        const detailInfo = String(r.record_category || '').trim() === '調撥'
            ? `<div class="small text-muted">${API.escapeHtml(r.out_dept || '-')} → ${API.escapeHtml(r.in_dept || '-')}</div>`
            : '';

        const balText = voided
            ? '-'
            : (r.balance_after !== null && r.balance_after !== undefined && r.balance_after !== '' ? String(r.balance_after) : '-');

        const safeIdJs = escapeJsSingleQuote(r.id);
        const actionBtn = voided
            ? `<button type="button" class="btn btn-sm btn-outline-secondary py-0 px-1" onclick="showVoidDetailModal('${escapeJsSingleQuote(r.void_name || '')}','${escapeJsSingleQuote(r.void_emp_id || '')}','${escapeJsSingleQuote(toTaipeiStr(r.updated_at || ''))}','${escapeJsSingleQuote(r.void_reason || '')}')">詳細</button>`
            : `<button type="button" class="btn btn-sm btn-outline-warning text-dark py-0 px-1" onclick="markCtrlSingleAbnormal('${safeIdJs}')">標記異常</button>`;

        return `
            <tr class="${voided ? 'table-light text-muted text-decoration-line-through' : ''}">
                <td>
                    ${!voided ? `<input type="checkbox" class="form-check-input ctrl-hist-chk" data-id="${API.escapeHtml(String(r.id))}" data-group="${API.escapeHtml(groupAttr)}" ${selectedCtrlHistIds.has(Number(r.id)) ? 'checked' : ''}>` : '-'}
                </td>
                <td class="font-monospace small">${API.escapeHtml(toTaipeiStr(r.created_at))}</td>
                <td>
                    <span class="badge ${badgeClass}">${API.escapeHtml(catLabel)}</span>
                    <div class="small mt-1">${API.escapeHtml(r.action_type || '')}</div>
                    ${detailInfo}
                </td>
                <td class="font-monospace small">${renderPrescribeDateCellHtml(r)}</td>
                <td class="font-monospace small">${API.escapeHtml(getOrderNoText(r))}</td>
                <td class="font-monospace small">${API.escapeHtml(getPatientNoText(r))}</td>
                <td class="text-start">
                    <div class="fw-bold">${API.escapeHtml(r.inv_code || '')}</div>
                    <div class="small">${API.escapeHtml(r.drug_name || '')}</div>
                </td>
                <td class="fw-bold ${Number(r.quantity) < 0 ? 'text-danger' : 'text-success'}">${API.escapeHtml(String(r.quantity ?? ''))}</td>
                <td class="fw-bold text-primary">${API.escapeHtml(balText)}</td>
                <td class="small">${API.escapeHtml(r.operator_name || '-')}</td>
                <td><span class="badge ${voided ? 'bg-secondary' : 'bg-success'}">${API.escapeHtml(r.record_status || '正常')}</span></td>
                <td>${renderStatusBadge(r)}</td>
                <td>${voided ? '-' : formatReviewerAuditHtml(r)}</td>
                <td>${voided ? '<span class="badge bg-secondary">已作廢</span>' : formatSapStatusNoteCell(r)}</td>
                <td>${voided ? '-' : formatSapUserTimeCell(r)}</td>
                <td>${actionBtn}</td>
            </tr>
        `;
    }

    function getDetailTableHead() {
        return `
            <thead class="table-light">
                <tr>
                    <th style="width:36px;">選</th>
                    <th>時間（台灣）</th>
                    <th>作業／項目</th>
                    <th>處方日期</th>
                    <th>領藥號/退藥號</th>
                    <th>病歷號</th>
                    <th>藥品</th>
                    <th>數量</th>
                    <th>結存量</th>
                    <th>藥師</th>
                    <th>紀錄狀態</th>
                    <th>覆核狀態/Note</th>
                    <th>覆核人／時間</th>
                    <th>SAP狀態/Note</th>
                    <th>操作人／時間</th>
                    <th>操作</th>
                </tr>
            </thead>
        `;
    }

    function syncShiftDrugCheckboxes(container) {
        if (!container) return;
        container.querySelectorAll('.ctrl-shift-drug-chk').forEach(dChk => {
            const grp = dChk.getAttribute('data-group') || '';
            const rowChks = Array.from(container.querySelectorAll(`.ctrl-hist-chk[data-group="${CSS.escape(grp)}"]`));
            if (!rowChks.length) {
                dChk.checked = false;
                dChk.indeterminate = false;
                return;
            }
            const checkedCnt = rowChks.filter(c => c.checked).length;
            dChk.checked = checkedCnt === rowChks.length;
            dChk.indeterminate = checkedCnt > 0 && checkedCnt < rowChks.length;
        });
    }

    function bindRowCheckboxes() {
        const container = document.getElementById('ctrlHistContainer');

        document.querySelectorAll('.ctrl-hist-chk').forEach(chk => {
            chk.addEventListener('change', () => {
                const id = Number(chk.getAttribute('data-id'));
                if (chk.checked) selectedCtrlHistIds.add(id);
                else selectedCtrlHistIds.delete(id);
                syncShiftDrugCheckboxes(container);
                updateSelectedCountUI();
            });
        });

        document.querySelectorAll('.ctrl-shift-drug-chk').forEach(dChk => {
            dChk.addEventListener('change', () => {
                const grp = dChk.getAttribute('data-group') || '';
                document.querySelectorAll(`.ctrl-hist-chk[data-group="${CSS.escape(grp)}"]`).forEach(chk => {
                    chk.checked = dChk.checked;
                    const id = Number(chk.getAttribute('data-id'));
                    if (dChk.checked) selectedCtrlHistIds.add(id);
                    else selectedCtrlHistIds.delete(id);
                });
                syncShiftDrugCheckboxes(container);
                updateSelectedCountUI();
            });
        });

        document.querySelectorAll('.ctrl-group-select-all').forEach(btn => {
            btn.addEventListener('click', () => {
                const grp = btn.getAttribute('data-group') || '';
                document.querySelectorAll(`.ctrl-hist-chk[data-group="${CSS.escape(grp)}"]`).forEach(chk => {
                    chk.checked = true;
                    selectedCtrlHistIds.add(Number(chk.getAttribute('data-id')));
                });
                syncShiftDrugCheckboxes(container);
                updateSelectedCountUI();
            });
        });

        document.querySelectorAll('.ctrl-group-deselect-all').forEach(btn => {
            btn.addEventListener('click', () => {
                const grp = btn.getAttribute('data-group') || '';
                document.querySelectorAll(`.ctrl-hist-chk[data-group="${CSS.escape(grp)}"]`).forEach(chk => {
                    chk.checked = false;
                    selectedCtrlHistIds.delete(Number(chk.getAttribute('data-id')));
                });
                syncShiftDrugCheckboxes(container);
                updateSelectedCountUI();
            });
        });

        syncShiftDrugCheckboxes(container);
    }

    function ensureShiftModeButton() {
        const reviewBtn = document.getElementById('ctrlHistModeReviewBtn');
        let shiftBtn = document.getElementById('ctrlHistModeShiftBtn');
        if (!shiftBtn && reviewBtn?.parentElement) {
            shiftBtn = document.createElement('button');
            shiftBtn.type = 'button';
            shiftBtn.id = 'ctrlHistModeShiftBtn';
            shiftBtn.textContent = '交班模式';
            reviewBtn.parentElement.prepend(shiftBtn);
        }
        if (shiftBtn && shiftBtn.dataset.boundShift !== '1') {
            shiftBtn.dataset.boundShift = '1';
            shiftBtn.addEventListener('click', async () => {
                ctrlHistMode = 'shift';
                syncModeButtonsLabel();
                await refreshShiftCalcRowsForCurrentPeriod();
                renderCtrlHistoryView();
            });
        }
    }

    function syncModeButtonsLabel() {
        ensureShiftModeButton();
        ensureExpandCollapseButtons();
        ensureBatchReviewActionControls();
        hideModeSideBadges();

        const shiftBtn = document.getElementById('ctrlHistModeShiftBtn');
        const itemBtn = document.getElementById('ctrlHistModeReviewBtn');
        const listBtn = document.getElementById('ctrlHistModeListBtn');

        if (shiftBtn) {
            shiftBtn.textContent = '交班模式';
            shiftBtn.className = ctrlHistMode === 'shift' ? 'btn btn-danger active fw-bold' : 'btn btn-outline-danger fw-bold';
        }
        if (itemBtn) {
            itemBtn.textContent = '項目模式';
            itemBtn.className = ctrlHistMode === 'review' ? 'btn btn-danger active fw-bold' : 'btn btn-outline-danger fw-bold';
        }
        if (listBtn) {
            listBtn.className = ctrlHistMode === 'list' ? 'btn btn-danger active fw-bold' : 'btn btn-outline-danger fw-bold';
        }
    }

    window.copyShiftPriceCode = async function (priceCode, el) {
        const text = String(priceCode || '').trim().toUpperCase();
        if (!text) return;
        let copied = false;
        try {
            if (navigator.clipboard?.writeText) {
                await navigator.clipboard.writeText(text);
                copied = true;
            }
        } catch (_) {}
        if (!copied) {
            const tmp = document.createElement('textarea');
            tmp.value = text;
            tmp.setAttribute('readonly', '');
            tmp.style.position = 'fixed';
            tmp.style.opacity = '0';
            document.body.appendChild(tmp);
            tmp.select();
            try { copied = document.execCommand('copy'); } catch (_) {}
            document.body.removeChild(tmp);
        }
        if (copied && el) {
            const oldHtml = el.innerHTML;
            el.innerHTML = `${API.escapeHtml(text)} <span class="badge bg-success">已複製</span>`;
            setTimeout(() => { if (el.isConnected) el.innerHTML = oldHtml; }, 1100);
        }
    };

    window.onShiftMarkAbnormalClick = async function (invCode) {
        const key = String(invCode || '').trim().toUpperCase();
        const row = shiftCalcRowsCache.find(r => String(r.inv_code || '').trim().toUpperCase() === key);
        if (!row || !row.editable) return;

        const currentReason = String(shiftAbnormalReasonMap[key] || document.getElementById('ctrlHistBatchReasonInput')?.value || '').trim();
        const ask = await Swal.fire({
            title: `標記實體點交異常（${API.escapeHtml(row.inv_code)}）`,
            html: `
                <div class="text-start small">
                    <div class="mb-2"><strong>藥品：</strong>${API.escapeHtml(row.drug_name || '')}</div>
                    <div class="mb-2"><strong>當班結存（理論）：</strong><span class="fw-bold text-primary">${row.current_balance}</span></div>
                    <label for="swalShiftAbnReason" class="form-label fw-bold text-danger mb-1">差異／交班 Note（必填）：</label>
                    <input type="text" id="swalShiftAbnReason" class="form-control form-control-sm" value="${API.escapeHtml(currentReason)}" placeholder="請輸入差異原因或交班 Note">
                </div>
            `,
            showCancelButton: true,
            confirmButtonText: '解鎖修改實體點交',
            cancelButtonText: '取消',
            confirmButtonColor: '#f59e0b',
            preConfirm: () => {
                const reason = String(document.getElementById('swalShiftAbnReason')?.value || '').trim();
                if (!reason) {
                    Swal.showValidationMessage('請先輸入差異／交班 Note');
                    return false;
                }
                return reason;
            }
        });

        if (!ask.isConfirmed || !ask.value) return;
        shiftAbnormalReasonMap[key] = ask.value;
        row.abnormalUnlocked = true;

        const reasonInp = document.getElementById('ctrlHistBatchReasonInput');
        if (reasonInp && !String(reasonInp.value || '').trim()) {
            reasonInp.value = ask.value;
        }

        renderShiftModeView();
        setTimeout(() => {
            const inp = document.querySelector(`#shiftMainRow_${CSS.escape(key)} .shift-actual-qty-input`);
            inp?.focus();
            inp?.select();
        }, 40);
    };

    window.onShiftActualQtyInput = function (invCode, val) {
        const key = String(invCode || '').trim().toUpperCase();
        const row = shiftCalcRowsCache.find(r => String(r.inv_code || '').trim().toUpperCase() === key);
        const theo = Number(row?.current_balance ?? 0);

        const cleanNum = typeof window.setHandoverActualQtyDraft === 'function'
            ? window.setHandoverActualQtyDraft(invCode, val)
            : (isNaN(parseInt(val, 10)) ? theo : parseInt(val, 10));

        if (row) row.actual_qty = cleanNum;

        const diff = cleanNum - theo;
        const mainTr = document.getElementById(`shiftMainRow_${key}`);
        const diffBox = document.getElementById(`shiftDiffBadge_${key}`);
        const inpEl = mainTr?.querySelector('.shift-actual-qty-input');

        if (mainTr) mainTr.classList.toggle('table-warning', diff !== 0);
        if (inpEl) {
            inpEl.classList.toggle('border-danger', diff !== 0);
            inpEl.classList.toggle('fw-bold', diff !== 0);
        }
        if (diffBox) {
            if (diff !== 0) {
                const sign = diff > 0 ? `+${diff}` : `${diff}`;
                const rText = shiftAbnormalReasonMap[key] ? `｜Note：${shiftAbnormalReasonMap[key]}` : '';
                diffBox.innerHTML = `<span class="badge bg-warning text-dark">差 ${API.escapeHtml(sign)}</span>${rText ? `<div class="small text-danger mt-1">${API.escapeHtml(rText)}</div>` : ''}`;
                diffBox.classList.remove('hidden');
            } else {
                diffBox.innerHTML = '';
                diffBox.classList.add('hidden');
            }
        }
    };

    function findMatchingHandoverForPeriod(startStr, endStr, station, handoverId = '') {
        const list = Array.isArray(window.handoverList) ? window.handoverList : [];
        if (handoverId) {
            const byId = list.find(h => h && String(h.id) === String(handoverId));
            if (byId) return byId;
        }
        const matched = list.find(h => {
            if (!h || String(h.check_status || '').trim() === '已作廢') return false;
            if (station && h.station && String(h.station).trim() !== station) return false;
            const hStart = toTaipeiStr(h.period_start || h.created_at);
            const hEnd = toTaipeiStr(h.locked_end || h.created_at);
            return hStart === startStr && hEnd === endStr;
        });
        if (matched) return matched;

        return {
            id: handoverId || '',
            station,
            shift_type: '交接班',
            check_status: '已封存',
            period_start: startStr,
            locked_end: endStr
        };
    }

    async function refreshShiftCalcRowsForCurrentPeriod() {
        const station = getCurrentStationName();
        if (station && (!Array.isArray(window.handoverList) || !window.handoverList.length)) {
            try {
                window.handoverList = await API.get('getHandovers', { station });
            } catch (_) {}
        }
        const { startStr, endStr, handoverId } = getActiveFilterBounds();
        const matchedHo = findMatchingHandoverForPeriod(startStr, endStr, station, handoverId);
        const rows = typeof window.computeHandoverShiftCalcRows === 'function'
            ? await window.computeHandoverShiftCalcRows(matchedHo, { syncActualWithBalance: false })
            : [];

        shiftCalcRowsCache = (rows || []).map(r => {
            const key = String(r.inv_code || '').trim().toUpperCase();
            const isUnlockedByAbnormal = Boolean(r.editable && r.abnormalUnlocked);
            const theo = Number(r.current_balance ?? 0);
            const nextActual = isUnlockedByAbnormal ? Number(r.actual_qty ?? theo) : theo;
            if (r.editable && !isUnlockedByAbnormal) {
                r.actual_qty = theo;
                window.setHandoverActualQtyDraft?.(r.inv_code, theo);
                delete shiftAbnormalReasonMap[key];
            }
            return {
                ...r,
                actual_qty: nextActual,
                abnormalUnlocked: isUnlockedByAbnormal
            };
        });
    }

    function renderShiftModeView() {
        hideModeSideBadges();
        const container = document.getElementById('ctrlHistContainer');
        if (!container) return;

        const kw = String(document.getElementById('ctrlHistKeyword')?.value || '').trim().toUpperCase();
        const matchingDetailRows = filterRows(ctrlHistRowsCache);

        const candidateCalcRows = (shiftCalcRowsCache || []).filter(row => {
            if (selectedFilterDrug) {
                const tInv = String(selectedFilterDrug.inv_code || '').trim().toUpperCase();
                const tPc = String(selectedFilterDrug.price_code || '').trim().toUpperCase();
                const rInv = String(row.inv_code || '').trim().toUpperCase();
                const rPc = String(row.price_code || '').trim().toUpperCase();
                return (tInv && rInv === tInv) || (tPc && rPc === tPc);
            }
            if (!kw) return true;
            const hay = `${row.inv_code || ''} ${row.price_code || ''} ${row.drug_name || ''}`.toUpperCase();
            return hay.includes(kw);
        });

        const enrichedRows = candidateCalcRows.map(row => {
            const invUpper = String(row.inv_code || '').trim().toUpperCase();
            const upperPc = String(row.price_code || '').trim().toUpperCase();
            const drugDetails = matchingDetailRows
                .filter(r => {
                    const rInv = String(r.inv_code || '').trim().toUpperCase();
                    const rPc = String(r.price_code || '').trim().toUpperCase();
                    return (invUpper && rInv === invUpper) || (upperPc && rPc === upperPc);
                })
                .sort((a, b) => {
                    const oCmp = compareOrderNoAsc(a, b);
                    if (oCmp !== 0) return oCmp;
                    return toTaipeiStr(a.created_at).localeCompare(toTaipeiStr(b.created_at));
                });
            return { row, drugDetails };
        });

        const totalDetailShown = enrichedRows.reduce((sum, item) => sum + item.drugDetails.length, 0);
        updateSelectedCountUI(totalDetailShown);

        const displayedRows = onlyShowWithDetailsInShift
            ? enrichedRows.filter(item => item.drugDetails.length > 0)
            : enrichedRows;

        if (!displayedRows.length) {
            container.innerHTML = '<div class="text-center text-muted py-4 border rounded bg-white">查無符合條件的管制藥結存與當班異動資料</div>';
            return;
        }

        const detailTableHead = getDetailTableHead();

        const rowsHtml = displayedRows.map(({ row, drugDetails }, idx) => {
            const invUpper = String(row.inv_code || '').trim().toUpperCase();
            const upperPc = String(row.price_code || '').trim().toUpperCase();
            const theo = Number(row.current_balance ?? 0);
            const act = Number(row.actual_qty ?? theo);
            const diff = act - theo;
            const hasDiff = diff !== 0;
            const canInputActual = Boolean(row.editable && row.abnormalUnlocked);
            const reasonText = String(shiftAbnormalReasonMap[invUpper] || '').trim();

            const transferVal = Number(row.transfer_qty ?? 0);
            const usageVal = Number(row.dispense_qty ?? 0);
            const nonSameDayRetVal = Number(row.non_same_day_return_qty ?? 0);
            const retCls = nonSameDayRetVal !== 0 ? 'text-info text-dark' : 'text-secondary';

            const pcHtml = upperPc
                ? `<div class="small text-muted font-monospace mt-1" style="cursor:pointer;user-select:all;" title="雙擊複製批價代碼" ondblclick="copyShiftPriceCode('${escapeJsSingleQuote(upperPc)}', this)">${API.escapeHtml(upperPc)}</div>`
                : `<div class="small text-muted mt-1">-</div>`;

            const diffBadgeHtml = `<div id="shiftDiffBadge_${API.escapeHtml(invUpper)}" class="mt-1 ${hasDiff ? '' : 'hidden'}">
                <span class="badge bg-warning text-dark">${API.escapeHtml(hasDiff ? `差 ${diff > 0 ? '+' + diff : diff}` : '')}</span>
                ${reasonText ? `<div class="small text-danger mt-1">Note：${API.escapeHtml(reasonText)}</div>` : ''}
            </div>`;

            const abnBtnLabel = (row.abnormalUnlocked || hasDiff) ? '已標記異常' : '標記異常';
            const abnBtnHtml = row.editable
                ? `<button type="button" class="btn btn-sm btn-outline-warning text-dark py-0 px-1 mt-1 fw-bold" onclick="onShiftMarkAbnormalClick('${escapeJsSingleQuote(row.inv_code)}')">${abnBtnLabel}</button>`
                : '';

            const detailRowId = `shiftDrugDetailRow_${idx}`;
            const grpToken = `shift_grp_${idx}`;
            const detailCount = drugDetails.length;
            const pendingCount = drugDetails.filter(d => !isVoidRow(d) && !isCtrlReviewedOrDone(d)).length;

            const detailToggleBtnHtml = detailCount > 0
                ? `<button type="button" class="btn btn-sm btn-outline-danger py-0 px-2 shift-toggle-detail-btn" data-target-id="${API.escapeHtml(detailRowId)}" data-count="${detailCount}">
                    展開明細 (${detailCount})
                   </button>`
                : `<button type="button" class="btn btn-sm btn-outline-secondary py-0 px-2" disabled>
                    明細 (0)
                   </button>`;

            const detailBodyHtml = drugDetails.map(d => renderRowHtml(d, grpToken)).join('');

            const detailSubRowHtml = detailCount > 0
                ? `<tr class="hidden bg-light" id="${API.escapeHtml(detailRowId)}">
                    <td colspan="7" class="p-2">
                        <div class="border border-primary rounded p-2 bg-white">
                            <div class="d-flex flex-wrap justify-content-between align-items-center mb-2 px-1 gap-2">
                                <div class="small fw-bold text-dark">
                                    ${API.escapeHtml(row.inv_code || '')} - ${API.escapeHtml(row.drug_name || '')}（共 ${detailCount} 筆）
                                </div>
                                <div class="d-flex gap-1">
                                    <button type="button" class="btn btn-sm btn-outline-danger py-0 px-2 ctrl-group-select-all" data-group="${API.escapeHtml(grpToken)}">全選此藥品</button>
                                    <button type="button" class="btn btn-sm btn-outline-secondary py-0 px-2 ctrl-group-deselect-all" data-group="${API.escapeHtml(grpToken)}">全取</button>
                                </div>
                            </div>
                            <div class="table-responsive">
                                <table class="table table-bordered table-hover table-sm text-center align-middle mb-0 bg-white">
                                    ${detailTableHead}
                                    <tbody>${detailBodyHtml}</tbody>
                                </table>
                            </div>
                        </div>
                    </td>
                </tr>`
                : '';

            return `
                <tr id="shiftMainRow_${API.escapeHtml(invUpper)}" class="${hasDiff ? 'table-warning' : 'bg-white'}">
                    <td class="fw-bold font-monospace py-2">
                        <div class="d-flex align-items-center justify-content-center gap-1">
                            <input type="checkbox" class="form-check-input ctrl-shift-drug-chk" data-group="${API.escapeHtml(grpToken)}" ${detailCount === 0 ? 'disabled' : ''}>
                            <span>${API.escapeHtml(row.inv_code || '')}</span>
                        </div>
                        ${pcHtml}
                    </td>
                    <td class="text-start fw-bold py-2">${API.escapeHtml(row.drug_name || '')}</td>
                    <td class="fw-bold text-secondary py-2">${row.prev_balance}${row.prev_balance_mismatch ? ' <span class="text-danger fw-bold">!</span>' : ''}</td>
                    <td class="py-2 lh-sm text-start">
                        <div class="fw-bold text-secondary">調撥量：${API.escapeHtml(formatSignedNum(transferVal))}</div>
                        <div class="fw-bold text-primary mt-1">耗用量：${API.escapeHtml(formatSignedNum(usageVal))}</div>
                        <div class="fw-bold ${retCls} mt-1">非當日退藥：${API.escapeHtml(formatSignedNum(nonSameDayRetVal))}</div>
                    </td>
                    <td class="fw-bold text-primary fs-6 py-2">${theo}</td>
                    <td class="py-2">
                        <div class="d-flex flex-column align-items-center">
                            <input type="number" class="form-control form-control-sm text-center shift-actual-qty-input ${hasDiff ? 'border-danger fw-bold' : ''}" style="width:76px;"
                                value="${act}" ${canInputActual ? '' : 'readonly'}
                                onchange="onShiftActualQtyInput('${escapeJsSingleQuote(row.inv_code)}', this.value)">
                            ${abnBtnHtml}
                        </div>
                        ${diffBadgeHtml}
                    </td>
                    <td class="py-2">
                        ${detailToggleBtnHtml}
                        ${pendingCount > 0 ? `<div class="small text-danger fw-bold mt-1">待覆核 ${pendingCount}</div>` : ''}
                    </td>
                </tr>
                ${detailSubRowHtml}
            `;
        }).join('');

        container.innerHTML = `
            <div class="table-responsive border rounded bg-white">
                <table class="table table-bordered table-hover table-sm text-center align-middle mb-0">
                    <thead class="table-danger">
                        <tr>
                            <th style="width:13%;">藥品代碼</th>
                            <th class="text-start">藥品名稱</th>
                            <th style="width:10%;">前班結存</th>
                            <th style="width:20%;">當班異動加總</th>
                            <th style="width:11%;">當班結存</th>
                            <th style="width:13%;">實體點交</th>
                            <th style="width:13%;">明細</th>
                        </tr>
                    </thead>
                    <tbody>${rowsHtml}</tbody>
                </table>
            </div>
        `;

        container.querySelectorAll('.shift-toggle-detail-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const cnt = parseInt(btn.getAttribute('data-count') || '0', 10);
                if (cnt <= 0) return;
                const targetId = btn.getAttribute('data-target-id');
                if (!targetId) return;
                const detailTr = document.getElementById(targetId);
                if (!detailTr) return;
                const nextHidden = !detailTr.classList.contains('hidden');
                detailTr.classList.toggle('hidden', nextHidden);
                btn.textContent = nextHidden ? `展開明細 (${cnt})` : `收合明細 (${cnt})`;
            });
        });

        bindRowCheckboxes();
    }

    function renderCtrlHistoryView() {
        syncModeButtonsLabel();
        if (ctrlHistMode === 'shift') {
            renderShiftModeView();
            return;
        }

        const container = document.getElementById('ctrlHistContainer');
        if (!container) return;

        const station = getCurrentStationName();
        const rows = filterRows(ctrlHistRowsCache);
        updateSelectedCountUI(rows.length);

        const tableHead = getDetailTableHead();

        if (!rows.length) {
            container.innerHTML = '<div class="text-center text-muted py-4 border rounded bg-white">本單位交接統計區間內查無符合條件的管制藥紀錄</div>';
            return;
        }

        if (ctrlHistMode === 'list') {
            const sorted = [...rows].sort((a, b) => toTaipeiStr(b.created_at).localeCompare(toTaipeiStr(a.created_at)));
            container.innerHTML = `
                <div class="table-responsive">
                    <table class="table table-bordered table-hover table-sm text-center align-middle mb-0">
                        ${tableHead}
                        <tbody>${sorted.map(r => renderRowHtml(r, '')).join('')}</tbody>
                    </table>
                </div>
            `;
        } else {
            const groups = new Map();
            rows.forEach(r => {
                const segName = classifyItemModeSegment(r);
                if (!groups.has(segName)) groups.set(segName, []);
                groups.get(segName).push(r);
            });

            const orderedKeys = Array.from(groups.keys()).sort((a, b) => compareItemModeSegment(a, b, station));

            container.innerHTML = orderedKeys.map((segName, idx) => {
                const rawList = groups.get(segName) || [];
                const sortedList = [...rawList].sort((a, b) => {
                    const orderCmp = compareOrderNoAsc(a, b);
                    if (orderCmp !== 0) return orderCmp;
                    return toTaipeiStr(a.created_at).localeCompare(toTaipeiStr(b.created_at));
                });

                const normalList = sortedList.filter(x => !isVoidRow(x));
                const unreviewedCount = normalList.filter(x => !isCtrlReviewedOrDone(x)).length;
                const grpToken = `grp_${idx}`;
                const hdrCls = segName === '管針調還'
                    ? 'bg-warning bg-opacity-25 text-dark'
                    : (segName === '非當日退藥' ? 'bg-info bg-opacity-25 text-dark' : 'bg-danger bg-opacity-10');

                return `
                    <div class="card mb-3 border-danger">
                        <div class="card-header ${hdrCls} d-flex flex-wrap justify-content-between align-items-center py-2 gap-2">
                            <div>
                                <strong class="text-danger me-2">${API.escapeHtml(segName)}</strong>
                                <span class="small fw-bold">正常筆數：${normalList.length} 筆（總 ${sortedList.length} 筆）｜待覆核：${unreviewedCount} 筆</span>
                            </div>
                            <div class="d-flex gap-1">
                                <button type="button" class="btn btn-sm btn-outline-danger py-0 px-2 ctrl-group-select-all" data-group="${API.escapeHtml(grpToken)}">全選此項目</button>
                                <button type="button" class="btn btn-sm btn-outline-secondary py-0 px-2 ctrl-group-deselect-all" data-group="${API.escapeHtml(grpToken)}">全取</button>
                            </div>
                        </div>
                        <div class="table-responsive">
                            <table class="table table-bordered table-hover table-sm text-center align-middle mb-0">
                                ${tableHead}
                                <tbody>${sortedList.map(r => renderRowHtml(r, grpToken)).join('')}</tbody>
                            </table>
                        </div>
                    </div>
                `;
            }).join('');
        }

        bindRowCheckboxes();
    }

    function ensureDrugFuzzyDropdown() {
        const kwInput = document.getElementById('ctrlHistKeyword');
        if (!kwInput) return { kwInput: null, dropdown: null };

        const parent = kwInput.parentElement;
        if (parent && getComputedStyle(parent).position === 'static') {
            parent.style.position = 'relative';
        }

        let dropdown = document.getElementById('ctrlHistDrugFuzzyDropdown');
        if (!dropdown && parent) {
            dropdown = document.createElement('div');
            dropdown.id = 'ctrlHistDrugFuzzyDropdown';
            dropdown.className = 'list-group position-absolute w-100 shadow';
            dropdown.style.cssText = 'z-index: 1060; max-height: 220px; overflow-y: auto; display: none; top: 100%; left: 0;';
            parent.appendChild(dropdown);
        }
        return { kwInput, dropdown };
    }

    function hideDrugFuzzyDropdown() {
        const dropdown = document.getElementById('ctrlHistDrugFuzzyDropdown');
        if (dropdown) {
            dropdown.style.display = 'none';
            dropdown.innerHTML = '';
        }
        drugDropdownActiveIdx = -1;
    }

    function selectFuzzyDrugItem(drug) {
        const kwInput = document.getElementById('ctrlHistKeyword');
        if (!drug) return;
        selectedFilterDrug = drug;
        if (kwInput) kwInput.value = `${drug.inv_code}${drug.drug_name ? ` - ${drug.drug_name}` : ''}`;
        hideDrugFuzzyDropdown();
        renderCtrlHistoryView();
    }

    function renderDrugFuzzyDropdown(queryText) {
        const { dropdown } = ensureDrugFuzzyDropdown();
        if (!dropdown) return;

        const q = String(queryText || '').trim().toUpperCase();
        const candidates = getCtrlDrugCandidates();
        const matched = q
            ? candidates.filter(d =>
                String(d.inv_code || '').toUpperCase().includes(q) ||
                String(d.price_code || '').toUpperCase().includes(q) ||
                String(d.drug_name || '').toUpperCase().includes(q)
            ).slice(0, 20)
            : candidates.slice(0, 20);

        drugDropdownActiveIdx = -1;
        if (!matched.length) {
            dropdown.innerHTML = '<div class="list-group-item small text-muted py-1">查無符合管制藥品項</div>';
            dropdown.style.display = 'block';
            return;
        }

        dropdown.innerHTML = matched.map((d, idx) => `
            <button type="button" class="list-group-item list-group-item-action small py-1 ${idx === 0 ? 'active' : ''}" data-idx="${idx}">
                <span class="font-monospace fw-bold">${API.escapeHtml(d.inv_code || d.price_code || '')}</span>
                ${d.price_code ? `<span class="text-muted ms-1">(${API.escapeHtml(d.price_code)})</span>` : ''}
                <span class="ms-1">${API.escapeHtml(d.drug_name || '')}</span>
            </button>
        `).join('');

        drugDropdownActiveIdx = 0;
        dropdown.style.display = 'block';

        dropdown.querySelectorAll('button[data-idx]').forEach(btn => {
            btn.addEventListener('mousedown', (e) => {
                e.preventDefault();
                const i = parseInt(btn.getAttribute('data-idx'), 10);
                if (matched[i]) selectFuzzyDrugItem(matched[i]);
            });
        });
    }

    function bindCtrlDrugFuzzyFilter() {
        const { kwInput, dropdown } = ensureDrugFuzzyDropdown();
        if (!kwInput || !dropdown || kwInput.dataset.fuzzyBound === '1') return;
        kwInput.dataset.fuzzyBound = '1';

        kwInput.addEventListener('focus', () => renderDrugFuzzyDropdown(kwInput.value));
        kwInput.addEventListener('input', () => {
            if (!kwInput.value.trim()) selectedFilterDrug = null;
            renderDrugFuzzyDropdown(kwInput.value.trim());
            renderCtrlHistoryView();
        });

        kwInput.addEventListener('keydown', (e) => {
            const btns = Array.from(dropdown.querySelectorAll('button[data-idx]'));
            if (!btns.length) return;
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                dropdown.style.display = 'block';
                drugDropdownActiveIdx = (drugDropdownActiveIdx + 1) % btns.length;
                btns.forEach((b, i) => b.classList.toggle('active', i === drugDropdownActiveIdx));
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                dropdown.style.display = 'block';
                drugDropdownActiveIdx = (drugDropdownActiveIdx - 1 + btns.length) % btns.length;
                btns.forEach((b, i) => b.classList.toggle('active', i === drugDropdownActiveIdx));
            } else if (e.key === 'Enter' && dropdown.style.display !== 'none') {
                e.preventDefault();
                const q = kwInput.value.trim().toUpperCase();
                const candidates = getCtrlDrugCandidates();
                const matched = q
                    ? candidates.filter(d =>
                        String(d.inv_code || '').toUpperCase().includes(q) ||
                        String(d.price_code || '').toUpperCase().includes(q) ||
                        String(d.drug_name || '').toUpperCase().includes(q)
                    ).slice(0, 20)
                    : candidates.slice(0, 20);
                const target = matched[drugDropdownActiveIdx >= 0 ? drugDropdownActiveIdx : 0];
                if (target) selectFuzzyDrugItem(target);
            } else if (e.key === 'Escape') {
                hideDrugFuzzyDropdown();
            }
        });

        document.addEventListener('click', (e) => {
            if (e.target !== kwInput && !dropdown.contains(e.target)) hideDrugFuzzyDropdown();
        });
    }

    function updateReviewProgressModal(doneCount, totalCount, statusLabel = '已覆核') {
        const safeTotal = Math.max(1, Number(totalCount || 1));
        const safeDone = Math.min(safeTotal, Math.max(0, Number(doneCount || 0)));
        const pct = Math.round((safeDone / safeTotal) * 100);

        const barEl = document.getElementById('swalReviewProgressBar');
        const pctEl = document.getElementById('swalReviewProgressPct');
        const detailEl = document.getElementById('swalReviewProgressDetail');

        if (barEl) {
            barEl.style.width = `${pct}%`;
            barEl.setAttribute('aria-valuenow', String(pct));
        }
        if (pctEl) {
            pctEl.textContent = `${pct}%`;
        }
        if (detailEl) {
            detailEl.textContent = `正在處理「${statusLabel || '退回待處理'}」：已完成 ${safeDone} / ${safeTotal} 筆`;
        }
    }

    function openReviewProgressModal(totalCount, statusLabel) {
        if (typeof Swal === 'undefined' || typeof Swal.fire !== 'function') return;
        const actionText = statusLabel ? `批次「${statusLabel}」` : '批次「退回待處理」';
        Swal.fire({
            title: '作業處理中，請稍後',
            html: `
                <div class="text-start small">
                    <div class="mb-2 fw-bold text-dark">${API.escapeHtml(actionText)}進行中，請勿關閉或重複點擊。</div>
                    <div class="d-flex justify-content-between align-items-center mb-1">
                        <span id="swalReviewProgressDetail" class="text-muted">準備開始：0 / ${totalCount} 筆</span>
                        <span id="swalReviewProgressPct" class="fw-bold text-primary font-monospace">0%</span>
                    </div>
                    <div class="progress" style="height: 18px;">
                        <div id="swalReviewProgressBar"
                            class="progress-bar progress-bar-striped progress-bar-animated bg-primary"
                            role="progressbar"
                            style="width: 0%;"
                            aria-valuenow="0"
                            aria-valuemin="0"
                            aria-valuemax="100"></div>
                    </div>
                </div>
            `,
            allowOutsideClick: false,
            allowEscapeKey: false,
            showConfirmButton: false
        });
        updateReviewProgressModal(0, totalCount, statusLabel);
    }

    async function updateReviewStatus(ids, reviewStatus, reviewReason) {
        if (isBatchReviewBusy) return;
        const validIds = (ids || []).filter(id => {
            const row = ctrlHistRowsCache.find(r => Number(r.id) === Number(id));
            return row && !isVoidRow(row);
        });

        if (!validIds.length) {
            await Swal.fire('請先勾選紀錄', '已作廢紀錄免覆核，請勾選正常紀錄', 'warning');
            return;
        }

        const chunkSize = 5;
        const chunks = [];
        for (let i = 0; i < validIds.length; i += chunkSize) {
            chunks.push(validIds.slice(i, i + chunkSize));
        }

        isBatchReviewBusy = true;
        openReviewProgressModal(validIds.length, reviewStatus);

        try {
            let processed = 0;
            for (const batchIds of chunks) {
                await API.post('updateCtrlReviewStatus', {
                    ids: batchIds,
                    review_status: reviewStatus,
                    review_reason: reviewReason || '',
                    station: getCurrentStationName(),
                    operator_id: window.currentUser?.empId || '',
                    operator_name: window.currentUser?.name || ''
                });
                processed += batchIds.length;
                updateReviewProgressModal(processed, validIds.length, reviewStatus);
            }

            selectedCtrlHistIds.clear();

            try {
                await window.fetchCtrlHistoryFromDB();
            } catch (refreshErr) {
                console.warn('重新載入覆核列表失敗:', refreshErr);
            }

            try {
                await window.refreshHandoverReviewBanner?.();
            } catch (bannerErr) {
                console.warn('更新交接覆核提示失敗:', bannerErr);
            }

            if (typeof Swal !== 'undefined' && typeof Swal.fire === 'function') {
                Swal.close();
                await Swal.fire({
                    icon: 'success',
                    title: reviewStatus ? `已完成 ${validIds.length} 筆「${reviewStatus}」` : `已完成 ${validIds.length} 筆「退回待處理」`,
                    timer: 1200,
                    showConfirmButton: false
                });
            }
        } catch (err) {
            if (typeof Swal !== 'undefined' && typeof Swal.fire === 'function') {
                Swal.close();
                await Swal.fire('覆核未完成', err.message || '無法更新覆核狀態', 'warning');
            }
        } finally {
            isBatchReviewBusy = false;
        }
    }

    window.markCtrlSingleAbnormal = async function (txId) {
        const row = ctrlHistRowsCache.find(r => String(r.id) === String(txId));
        if (!row || isVoidRow(row)) return;

        const defaultOp = window.currentUser?.empId
            ? { empId: window.currentUser.empId, name: window.currentUser.name || '' }
            : null;
        let selectedOp = defaultOp ? { ...defaultOp } : null;
        let activeIdx = -1;

        const res = await Swal.fire({
            title: '標記異常驗證',
            html: `
                <div class="text-start small">
                    <div class="mb-2"><strong>藥品：</strong>${API.escapeHtml(row.inv_code || '')} - ${API.escapeHtml(row.drug_name || '')}</div>
                    <div class="mb-2 position-relative">
                        <label for="swalAbnOpInput" class="form-label fw-bold mb-1">操作藥師：</label>
                        <input type="text" id="swalAbnOpInput" class="form-control form-control-sm" autocomplete="off"
                            value="${defaultOp ? API.escapeHtml(`${defaultOp.name} (${defaultOp.empId})`) : ''}">
                        <div id="swalAbnOpDropdown" class="list-group position-absolute w-100 shadow" style="z-index:2050;max-height:160px;overflow-y:auto;display:none;"></div>
                        <div id="swalAbnOpSelected" class="text-primary fw-bold mt-1">
                            ${defaultOp ? `已選：${API.escapeHtml(defaultOp.name)} (${API.escapeHtml(defaultOp.empId)})` : '尚未選擇藥師'}
                        </div>
                    </div>
                    <div class="mb-2">
                        <label for="swalAbnPwdInput" class="form-label fw-bold mb-1">藥師密碼：</label>
                        <input type="password" id="swalAbnPwdInput" class="form-control form-control-sm" autocomplete="new-password">
                    </div>
                    <div>
                        <label for="swalAbnReasonInput" class="form-label fw-bold text-danger mb-1">異常 Note 說明（不可空白）：</label>
                        <input type="text" id="swalAbnReasonInput" class="form-control form-control-sm" autocomplete="off" value="${API.escapeHtml(row.review_reason || '')}">
                    </div>
                </div>
            `,
            showCancelButton: true,
            confirmButtonText: '確認標記異常',
            cancelButtonText: '取消',
            confirmButtonColor: '#f59e0b',
            didOpen: () => {
                const opInput = document.getElementById('swalAbnOpInput');
                const dropEl = document.getElementById('swalAbnOpDropdown');
                const selEl = document.getElementById('swalAbnOpSelected');
                let matches = [];

                const chooseUser = (u) => {
                    if (!u) return;
                    selectedOp = { empId: u.empId, name: u.name };
                    opInput.value = `${u.name} (${u.empId})`;
                    if (selEl) selEl.textContent = `已選：${u.name} (${u.empId})`;
                    dropEl.style.display = 'none';
                    activeIdx = -1;
                    document.getElementById('swalAbnPwdInput')?.focus();
                };

                opInput?.addEventListener('input', (e) => {
                    selectedOp = null;
                    if (selEl) selEl.textContent = '請從下拉清單選擇藥師';
                    const kw = String(e.target.value || '').trim().toUpperCase();
                    dropEl.innerHTML = '';
                    activeIdx = -1;
                    if (!kw) {
                        dropEl.style.display = 'none';
                        return;
                    }
                    matches = (window.realUserDB || []).filter(u =>
                        String(u.empId || '').toUpperCase().includes(kw) ||
                        String(u.name || '').toUpperCase().includes(kw)
                    ).slice(0, 12);
                    if (!matches.length) {
                        dropEl.innerHTML = '<div class="list-group-item small text-muted py-1">查無符合藥師</div>';
                        dropEl.style.display = 'block';
                        return;
                    }
                    dropEl.innerHTML = matches.map((u, idx) => `
                        <button type="button" class="list-group-item list-group-item-action small py-1 ${idx === 0 ? 'active' : ''}" data-idx="${idx}">
                            ${API.escapeHtml(u.name)} (${API.escapeHtml(u.empId)})
                        </button>
                    `).join('');
                    activeIdx = 0;
                    dropEl.style.display = 'block';
                    dropEl.querySelectorAll('[data-idx]').forEach(btn => {
                        btn.addEventListener('click', () => chooseUser(matches[parseInt(btn.getAttribute('data-idx'), 10)]));
                    });
                });

                opInput?.addEventListener('keydown', (e) => {
                    const btns = Array.from(dropEl.querySelectorAll('button[data-idx]'));
                    if (!btns.length) return;
                    if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        activeIdx = (activeIdx + 1) % btns.length;
                    } else if (e.key === 'ArrowUp') {
                        e.preventDefault();
                        activeIdx = (activeIdx - 1 + btns.length) % btns.length;
                    } else if (e.key === 'Enter') {
                        e.preventDefault();
                        chooseUser(matches[activeIdx >= 0 ? activeIdx : 0]);
                        return;
                    }
                    btns.forEach((b, i) => b.classList.toggle('active', i === activeIdx));
                });
            },
            preConfirm: () => {
                const rawInput = String(document.getElementById('swalAbnOpInput')?.value || '').trim();
                if (!selectedOp?.empId && rawInput) {
                    const m = rawInput.match(/\(([^)]+)\)$/);
                    const idCand = (m ? m[1] : rawInput).trim().toUpperCase();
                    const found = (window.realUserDB || []).find(u =>
                        String(u.empId || '').toUpperCase() === idCand || String(u.name || '').toUpperCase() === rawInput.toUpperCase()
                    );
                    if (found) selectedOp = { empId: found.empId, name: found.name };
                }
                const pwd = String(document.getElementById('swalAbnPwdInput')?.value || '').trim();
                const reason = String(document.getElementById('swalAbnReasonInput')?.value || '').trim();
                if (!selectedOp?.empId) {
                    Swal.showValidationMessage('請先選擇操作藥師');
                    return false;
                }
                if (!pwd) {
                    Swal.showValidationMessage('請輸入藥師密碼');
                    return false;
                }
                if (!reason) {
                    Swal.showValidationMessage('異常 Note 說明不可空白');
                    return false;
                }
                return { empId: selectedOp.empId, name: selectedOp.name, password: pwd, reason };
            }
        });

        if (!res.isConfirmed || !res.value) return;
        try {
            await API.post('login', { userId: res.value.empId, password: res.value.password });
            await API.post('updateCtrlReviewStatus', {
                ids: [row.id],
                review_status: '異常',
                review_reason: res.value.reason,
                station: getCurrentStationName(),
                operator_id: res.value.empId,
                operator_name: res.value.name
            });
            selectedCtrlHistIds.clear();
            await window.fetchCtrlHistoryFromDB();
            await window.refreshHandoverReviewBanner?.();
            await Swal.fire({ icon: 'success', title: '已標記為異常', timer: 1200, showConfirmButton: false });
        } catch (err) {
            await Swal.fire('標記失敗', err.message || '藥師密碼驗證失敗', 'error');
        }
    };

    window.fetchCtrlHistoryFromDB = async function () {
        bindCtrlDrugFuzzyFilter();
        ensureShiftModeButton();
        ensureExpandCollapseButtons();
        ensureBatchReviewActionControls();
        hideModeSideBadges();

        const station = getCurrentStationName();
        const stTextEl = document.getElementById('ctrlHistStationText');
        if (stTextEl) stTextEl.textContent = `單位：${station || '全部'}`;

        const sInp = document.getElementById('ctrlHistStartDateTime');
        const eInp = document.getElementById('ctrlHistEndDateTime');
        if (sInp && eInp && (!sInp.value || !eInp.value)) {
            syncPeriodInputsFromBounds(overridePeriodBounds || getHandoverDerivedBounds());
        }

        const { startStr, endStr, startDate, endDate } = getActiveFilterBounds();
        if (startStr && endStr && endStr < startStr) {
            await Swal.fire('時間區間錯誤', '統計迄時間不可早於統計起時間', 'warning');
            return;
        }

        const rows = await API.get('getTransactions', { startDate, endDate, isCtrl: '1' });
        ctrlHistRowsCache = (Array.isArray(rows) ? rows : []).filter(r => {
            if (!belongsToLoginStation(r, station)) return false;
            const tp = toTaipeiStr(r.created_at);
            return tp && tp >= startStr && tp <= endStr;
        });

        await refreshShiftCalcRowsForCurrentPeriod();
        renderCtrlHistoryView();
    };

    window.initCtrlHistorySection = async function () {
        ctrlHistMode = 'shift';
        onlyShowWithDetailsInShift = false;
        overridePeriodBounds = null;
        shiftAbnormalReasonMap = {};
        selectedCtrlHistIds.clear();
        selectedFilterDrug = null;
        const kwInput = document.getElementById('ctrlHistKeyword');
        if (kwInput) kwInput.value = '';
        const stSel = document.getElementById('ctrlHistReviewStatus');
        if (stSel) stSel.value = '待處理';
        syncModeButtonsLabel();
        syncPeriodInputsFromBounds(getHandoverDerivedBounds());
        await window.fetchCtrlHistoryFromDB();
    };

    window.openCtrlHistoryInShiftMode = async function (opts = {}) {
        overridePeriodBounds = getHandoverDerivedBounds(opts);
        syncPeriodInputsFromBounds(overridePeriodBounds);
        ctrlHistMode = 'shift';
        onlyShowWithDetailsInShift = false;
        selectedFilterDrug = null;
        selectedCtrlHistIds.clear();
        const kwInput = document.getElementById('ctrlHistKeyword');
        if (kwInput) kwInput.value = '';
        const stSel = document.getElementById('ctrlHistReviewStatus');
        if (stSel) stSel.value = '待處理';
        syncModeButtonsLabel();
        window.switchTab?.('ctrl-history');
        await window.fetchCtrlHistoryFromDB();
    };

    window.jumpToCtrlHistoryUnreviewed = async function (opts = {}) {
        overridePeriodBounds = getHandoverDerivedBounds(opts);
        syncPeriodInputsFromBounds(overridePeriodBounds);
        ctrlHistMode = 'shift';
        onlyShowWithDetailsInShift = false;
        selectedFilterDrug = null;
        selectedCtrlHistIds.clear();
        const stSel = document.getElementById('ctrlHistReviewStatus');
        const typeSel = document.getElementById('ctrlHistTypeFilter');
        const kwInput = document.getElementById('ctrlHistKeyword');
        if (stSel) stSel.value = '待處理';
        if (typeSel) typeSel.value = '全部';
        if (kwInput) kwInput.value = '';
        syncModeButtonsLabel();
        window.switchTab?.('ctrl-history');
        await window.fetchCtrlHistoryFromDB();
    };

    function exportCtrlHistoryCsv() {
        const rows = filterRows(ctrlHistRowsCache);
        if (!rows.length) {
            Swal.fire('無資料可匯出', '目前篩選條件下沒有紀錄', 'info');
            return;
        }
        const headers = ['時間（台灣）', '分類', '項目', '處方日期', '領藥號/退藥號', '病歷號', '藥品代碼', '藥品名稱', '數量', '結存量', '藥師', '紀錄狀態', '覆核狀態', '覆核 Note', '覆核人', '覆核時間', 'SAP 狀態', 'SAP Note', 'SAP 操作人', 'SAP 時間'];
        const csvLines = [headers.join(',')].concat(rows.map(r => {
            const voided = isVoidRow(r);
            const balCsv = voided ? '-' : (r.balance_after ?? '-');
            return [
                toTaipeiStr(r.created_at),
                classifyCtrlCategory(r),
                r.action_type,
                getDisplayPrescribeDateText(r),
                getOrderNoText(r),
                getPatientNoText(r),
                r.inv_code,
                r.drug_name,
                r.quantity,
                balCsv,
                r.operator_name,
                r.record_status,
                getReviewStatusText(r),
                voided ? '' : (r.review_reason || ''),
                voided ? '' : (r.reviewed_by_name || r.reviewed_by_id || ''),
                voided ? '' : toTaipeiStr(r.reviewed_at || ''),
                voided ? '' : (r.sap_status || ''),
                voided ? '' : (r.sap_reason || ''),
                voided ? '' : (r.sap_updated_by_name || r.sap_updated_by_id || ''),
                voided ? '' : toTaipeiStr(r.sap_updated_at || '')
            ].map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',');
        }));

        const blob = new Blob(['\uFEFF' + csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `覆核管制藥_${getCurrentStationName() || '全部'}_${getTodayDateStr()}.csv`;
        a.click();
    }

    function resolveTargetSameDayStr() {
        const sInp = document.getElementById('ctrlHistStartDateTime');
        const fromInput = parseFromDateTimeLocal(sInp?.value, false).substring(0, 10);
        if (/^\d{4}-\d{2}-\d{2}$/.test(fromInput)) return fromInput;

        const fromOverride = String(overridePeriodBounds?.startDate || overridePeriodBounds?.startStr || '').substring(0, 10);
        if (/^\d{4}-\d{2}-\d{2}$/.test(fromOverride)) return fromOverride;

        const derived = getHandoverDerivedBounds();
        if (/^\d{4}-\d{2}-\d{2}$/.test(derived.startDate)) return derived.startDate;

        return getTodayDateStr();
    }

    function ensureReviewRangeButtons() {
        const resetBtn = document.getElementById('ctrlHistResetPeriodBtn');
        const nowBtn = document.getElementById('ctrlHistNowBtn');
        const todayBtn = document.getElementById('ctrlHistTodayBtn');

        if (resetBtn) resetBtn.className = 'btn btn-sm btn-outline-dark py-0 px-2';
        if (nowBtn) {
            nowBtn.textContent = '交接班至現在';
            nowBtn.className = 'btn btn-sm btn-outline-dark py-0 px-2';
        }
        if (todayBtn) {
            todayBtn.textContent = '本日';
            todayBtn.className = 'btn btn-sm btn-outline-primary py-0 px-2';
        }

        let sameDayBtn = document.getElementById('ctrlHistSameDayBtn');
        if (!sameDayBtn && todayBtn?.parentElement) {
            sameDayBtn = document.createElement('button');
            sameDayBtn.type = 'button';
            sameDayBtn.id = 'ctrlHistSameDayBtn';
            sameDayBtn.textContent = '當日';
            sameDayBtn.title = '將區間設為所選交接／統計日期的 00:00:00 至 23:59:59';
            todayBtn.parentElement.insertBefore(sameDayBtn, todayBtn);
        }

        if (sameDayBtn) {
            sameDayBtn.className = 'btn btn-sm btn-outline-dark py-0 px-2';
            if (sameDayBtn.dataset.boundSameDay !== '1') {
                sameDayBtn.dataset.boundSameDay = '1';
                sameDayBtn.addEventListener('click', async () => {
                    const targetDay = resolveTargetSameDayStr();
                    const bounds = {
                        handoverId: '',
                        startStr: `${targetDay} 00:00:00`,
                        endStr: `${targetDay} 23:59:59`,
                        startDate: targetDay,
                        endDate: targetDay
                    };
                    overridePeriodBounds = bounds;
                    syncPeriodInputsFromBounds(bounds);
                    await window.fetchCtrlHistoryFromDB();
                });
            }
        }

        if (todayBtn && todayBtn.dataset.boundToday !== '1') {
            todayBtn.dataset.boundToday = '1';
            todayBtn.addEventListener('click', async () => {
                const todayStr = getTodayDateStr();
                const bounds = {
                    handoverId: '',
                    startStr: `${todayStr} 00:00:00`,
                    endStr: toTaipeiStr(getTaipeiNowDateTimeLocalStr()),
                    startDate: todayStr,
                    endDate: todayStr
                };
                overridePeriodBounds = bounds;
                syncPeriodInputsFromBounds(bounds);
                await window.fetchCtrlHistoryFromDB();
            });
        }
    }

    function stripKeyPickupGreenHint() {
        const keySection = document.getElementById('content-ctrl-key-handover');
        if (!keySection) return;
        keySection.querySelectorAll('.text-success').forEach(el => {
            if (String(el.textContent || '').includes('取走鑰匙：')) {
                el.remove();
            }
        });
    }

    document.addEventListener('DOMContentLoaded', () => {
        bindCtrlDrugFuzzyFilter();
        ensureShiftModeButton();
        ensureExpandCollapseButtons();
        ensureBatchReviewActionControls();
        hideModeSideBadges();
        syncModeButtonsLabel();
        ensureReviewRangeButtons();
        stripKeyPickupGreenHint();

        const keyObserver = new MutationObserver(() => stripKeyPickupGreenHint());
        const keyContainer = document.getElementById('content-ctrl-key-handover');
        if (keyContainer) {
            keyObserver.observe(keyContainer, { childList: true, subtree: true });
        }

        document.getElementById('ctrlHistModeReviewBtn')?.addEventListener('click', () => {
            ctrlHistMode = 'review';
            syncModeButtonsLabel();
            renderCtrlHistoryView();
        });
        document.getElementById('ctrlHistModeListBtn')?.addEventListener('click', () => {
            ctrlHistMode = 'list';
            syncModeButtonsLabel();
            renderCtrlHistoryView();
        });

        document.getElementById('ctrlHistResetPeriodBtn')?.addEventListener('click', async () => {
            const bounds = getHandoverDerivedBounds();
            overridePeriodBounds = bounds;
            syncPeriodInputsFromBounds(bounds);
            await window.fetchCtrlHistoryFromDB();
        });

        document.getElementById('ctrlHistNowBtn')?.addEventListener('click', async () => {
            const base = getHandoverDerivedBounds();
            const bounds = {
                startStr: base.startStr,
                endStr: toTaipeiStr(getTaipeiNowDateTimeLocalStr()),
                startDate: base.startStr.substring(0, 10),
                endDate: getTodayDateStr()
            };
            overridePeriodBounds = bounds;
            syncPeriodInputsFromBounds(bounds);
            await window.fetchCtrlHistoryFromDB();
        });

        ['ctrlHistStartDateTime', 'ctrlHistEndDateTime'].forEach(id => {
            document.getElementById(id)?.addEventListener('change', async () => {
                overridePeriodBounds = null;
                await window.fetchCtrlHistoryFromDB();
            });
        });

        document.getElementById('ctrlHistSearchBtn')?.addEventListener('click', async () => {
            await window.fetchCtrlHistoryFromDB();
        });
        document.getElementById('ctrlHistDownloadCsvBtn')?.addEventListener('click', exportCtrlHistoryCsv);

        ['ctrlHistTypeFilter', 'ctrlHistReviewStatus'].forEach(id => {
            document.getElementById(id)?.addEventListener('change', renderCtrlHistoryView);
        });

        document.getElementById('ctrlHistSelectAllBtn')?.addEventListener('click', () => {
            document.querySelectorAll('.ctrl-hist-chk').forEach(c => {
                c.checked = true;
                selectedCtrlHistIds.add(Number(c.getAttribute('data-id')));
            });
            const container = document.getElementById('ctrlHistContainer');
            syncShiftDrugCheckboxes(container);
            updateSelectedCountUI();
        });
        document.getElementById('ctrlHistDeselectAllBtn')?.addEventListener('click', () => {
            document.querySelectorAll('.ctrl-hist-chk').forEach(c => { c.checked = false; });
            selectedCtrlHistIds.clear();
            const container = document.getElementById('ctrlHistContainer');
            syncShiftDrugCheckboxes(container);
            updateSelectedCountUI();
        });

        document.getElementById('ctrlHistBatchApproveBtn')?.addEventListener('click', async () => {
            const reason = String(document.getElementById('ctrlHistBatchReasonInput')?.value || '').trim();
            await updateReviewStatus(Array.from(selectedCtrlHistIds), '已覆核', reason);
        });
        document.getElementById('ctrlHistBatchClearBtn')?.addEventListener('click', async () => {
            await updateReviewStatus(Array.from(selectedCtrlHistIds), '', '');
        });
    });
})();
