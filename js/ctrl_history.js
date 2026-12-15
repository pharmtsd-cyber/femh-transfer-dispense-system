// js/ctrl_history.js 
(function () {
    let ctrlHistMode = 'review'; // 'review' (項目模式) | 'list' (時間模式)
    let ctrlHistRowsCache = [];
    let selectedCtrlHistIds = new Set();
    let overridePeriodBounds = null;
    let isBatchReviewBusy = false;
    let selectedFilterDrug = null; // { inv_code, price_code, drug_name }
    let drugDropdownActiveIdx = -1;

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

    function isReturnRecord(r) {
        return String(r?.action_type || '').includes('退藥') || Number(r?.quantity) > 0;
    }

    function getOrderNoText(r) {
        const isReturn = isReturnRecord(r);
        const val = isReturn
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
        if (mDash) {
            return `${mDash[1]}-${mDash[2].padStart(2, '0')}-${mDash[3].padStart(2, '0')}`;
        }
        const mCompact = s.match(/^(\d{4})(\d{2})(\d{2})/);
        if (mCompact) {
            return `${mCompact[1]}-${mCompact[2]}-${mCompact[3]}`;
        }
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
        const candidates = segs.slice(1);
        for (const seg of candidates) {
            const mTs = seg.match(/^S(\d{4})(\d{2})(\d{2})\d{4,}$/i);
            if (mTs && isValidCalendarDate(mTs[1], mTs[2], mTs[3])) {
                return `${mTs[1]}-${mTs[2]}-${mTs[3]}`;
            }
        }
        for (const seg of candidates) {
            const mDate = seg.match(/^S(\d{4})(\d{2})(\d{2})$/i);
            if (mDate && isValidCalendarDate(mDate[1], mDate[2], mDate[3])) {
                return `${mDate[1]}-${mDate[2]}-${mDate[3]}`;
            }
        }
        return '';
    }

    function isBarcodeReturnRow(r) {
        if (!isReturnRecord(r)) return false;
        const mode = String(r?.input_mode || '').trim();
        if (mode === '手動') return false;
        if (mode === '條碼' || mode.includes('QR') || mode.includes('條碼')) return true;
        return Boolean(String(r?.raw_barcode || '').trim());
    }

    function isNonSameDayOpdBarcodeReturn(r) {
        const station = getCurrentStationName();
        if (station !== '門診藥局') return false;
        if (!isBarcodeReturnRow(r)) return false;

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

    function extractBoundsFromHandoverDom(opts = {}) {
        const rangeEl = document.getElementById('handoverPeriodRangeText');
        const txt = (rangeEl?.textContent || '').trim();
        const matches = txt.match(/\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}:\d{2})?/g) || [];

        if (matches.length >= 2) {
            const s = toTaipeiStr(matches[0]);
            const e = toTaipeiStr(matches[1]);
            const startStr = /^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s} 00:00:00` : s.substring(0, 19);
            const endStr = /^\d{4}-\d{2}-\d{2}$/.test(e) ? `${e} 23:59:59` : e.substring(0, 19);
            return {
                startStr,
                endStr,
                startDate: startStr.substring(0, 10),
                endDate: endStr.substring(0, 10)
            };
        }

        if (opts.startDate || opts.endDate) {
            const sDate = opts.startDate || opts.endDate || getTodayDateStr();
            const eDate = opts.endDate || opts.startDate || getTodayDateStr();
            return {
                startStr: `${sDate} 00:00:00`,
                endStr: `${eDate} 23:59:59`,
                startDate: sDate,
                endDate: eDate
            };
        }

        return null;
    }

    function syncPeriodInputsFromBounds(bounds) {
        if (!bounds) return;
        const sInp = document.getElementById('ctrlHistStartDateTime');
        const eInp = document.getElementById('ctrlHistEndDateTime');
        if (sInp) sInp.value = formatToDateTimeLocal(bounds.startStr);
        if (eInp) eInp.value = formatToDateTimeLocal(bounds.endStr);
    }

    function getHandoverPeriodBounds() {
        const sInp = document.getElementById('ctrlHistStartDateTime');
        const eInp = document.getElementById('ctrlHistEndDateTime');
        const customStart = parseFromDateTimeLocal(sInp?.value, false);
        const customEnd = parseFromDateTimeLocal(eInp?.value, true);

        if (customStart && customEnd) {
            return {
                startStr: customStart,
                endStr: customEnd,
                startDate: customStart.substring(0, 10),
                endDate: customEnd.substring(0, 10)
            };
        }

        if (overridePeriodBounds && overridePeriodBounds.startStr && overridePeriodBounds.endStr) {
            return { ...overridePeriodBounds };
        }

        const domBounds = extractBoundsFromHandoverDom();
        if (domBounds) return domBounds;

        const today = getTodayDateStr();
        return {
            startStr: `${today} 00:00:00`,
            endStr: `${today} 23:59:59`,
            startDate: today,
            endDate: today
        };
    }

    function isVoidRow(r) {
        return r.record_status === '已作廢';
    }

    function classifyCtrlCategory(r) {
        if (isNonSameDayOpdBarcodeReturn(r)) return '非當日退藥';
        const cat = String(r.record_category || '').trim();
        const act = String(r.action_type || '').trim();
        if (cat === '調撥' || act.includes('調撥')) return '調撥管制藥';
        if (act.includes('退藥') || Number(r.quantity) > 0) return '退藥';
        return '調劑';
    }

    function classifyItemModeSegment(r) {
        if (isNonSameDayOpdBarcodeReturn(r)) {
            return '非當日退藥';
        }
        const act = String(r.action_type || '').trim();
        if (act) return act;
        const cat = String(r.record_category || '').trim();
        if (cat === '調撥') return '一般調撥';
        if (Number(r.quantity) > 0) return '退藥';
        return '調劑';
    }

    function getSegmentSortRank(segName, station) {
        const cleanSeg = String(segName || '').trim();
        if (cleanSeg === '藥庫批次調撥') return 0;
        if (cleanSeg === '非當日退藥') return 1;
        if (station === '住院藥局') {
            if (cleanSeg === '藥車過帳') return 98;
            if (cleanSeg === '核發管針') return 99;
        }
        return 10;
    }

    function compareItemModeSegment(a, b, station) {
        const rankA = getSegmentSortRank(a, station);
        const rankB = getSegmentSortRank(b, station);
        if (rankA !== rankB) return rankA - rankB;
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

    function getReviewStatusText(r) {
        if (isVoidRow(r)) return '免覆核';
        const raw = String(r?.sap_status || '').trim();
        if (!raw || raw === '待處理') return '待處理';
        return raw;
    }

    function isCtrlReviewedOrDone(r) {
        if (!r || isVoidRow(r)) return false;
        return getReviewStatusText(r) !== '待處理';
    }

    function updateSelectedCountUI() {
        const label = document.getElementById('ctrlHistSelectedCountLabel');
        if (label) label.textContent = `已選 ${selectedCtrlHistIds.size} 筆明細`;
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
                    price_code: String(d.price_code || '').trim(),
                    drug_name: name
                });
            }
        });
        return Array.from(map.values()).sort(compareDrugCode);
    }

    function filterRows(rows) {
        const station = getCurrentStationName();
        const typeFilter = document.getElementById('ctrlHistTypeFilter')?.value || '全部';
        const kw = (document.getElementById('ctrlHistKeyword')?.value || '').trim().toUpperCase();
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
                } else if (revFilter === '已覆核' || revFilter === '已完成') {
                    if (!isCtrlReviewedOrDone(r)) return false;
                } else if (curStatus !== revFilter) {
                    return false;
                }
            }
            return true;
        });
    }

    function renderStatusBadge(r) {
        if (isVoidRow(r)) {
            return '<span class="badge bg-light text-muted border">免覆核（已作廢）</span>';
        }
        const st = getReviewStatusText(r);
        if (st === '已覆核') return '<span class="badge bg-success">已覆核</span>';
        if (st === '異常') {
            const title = r.sap_reason ? ` title="${API.escapeHtml(r.sap_reason)}"` : '';
            return `<span class="badge bg-warning text-dark"${title}>異常</span>`;
        }
        return '<span class="badge bg-secondary">待處理</span>';
    }

    function renderRowHtml(r, groupAttr = '') {
        const voided = isVoidRow(r);
        const catLabel = classifyCtrlCategory(r);
        const badgeClass = catLabel === '非當日退藥'
            ? 'bg-info text-dark'
            : (catLabel === '調撥管制藥'
                ? 'bg-primary'
                : (catLabel === '退藥' ? 'bg-warning text-dark' : 'bg-danger'));

        const detailInfo = String(r.record_category || '').trim() === '調撥'
            ? `<div class="small text-muted">${API.escapeHtml(r.out_dept || '-')} → ${API.escapeHtml(r.in_dept || '-')}</div>`
            : '';

        const tpTime = toTaipeiStr(r.created_at);
        const balText = voided
            ? '-'
            : (r.balance_after !== null && r.balance_after !== undefined && r.balance_after !== ''
                ? String(r.balance_after)
                : '-');

        const orderNo = getOrderNoText(r);
        const patientNo = getPatientNoText(r);
        const prescribeDateHtml = renderPrescribeDateCellHtml(r);
        const safeIdJs = escapeJsSingleQuote(r.id);

        const actionBtn = voided
            ? `<button type="button" class="btn btn-sm btn-outline-secondary py-0 px-1" onclick="showVoidDetailModal('${escapeJsSingleQuote(r.void_name || '')}','${escapeJsSingleQuote(r.void_emp_id || '')}','${escapeJsSingleQuote(toTaipeiStr(r.updated_at || ''))}','${escapeJsSingleQuote(r.void_reason || '')}')">詳細</button>`
            : `<button type="button" class="btn btn-sm btn-outline-warning text-dark py-0 px-1" onclick="markCtrlSingleAbnormal('${safeIdJs}')">異常</button>`;

        return `
            <tr class="${voided ? 'table-light text-muted text-decoration-line-through' : ''}">
                <td>
                    ${!voided ? `<input type="checkbox" class="form-check-input ctrl-hist-chk" data-id="${API.escapeHtml(String(r.id))}" data-group="${API.escapeHtml(groupAttr)}" ${selectedCtrlHistIds.has(Number(r.id)) ? 'checked' : ''}>` : '-'}
                </td>
                <td class="font-monospace small">${API.escapeHtml(tpTime)}</td>
                <td>
                    <span class="badge ${badgeClass}">${API.escapeHtml(catLabel)}</span>
                    <div class="small mt-1">${API.escapeHtml(r.action_type || '')}</div>
                    ${detailInfo}
                </td>
                <td class="font-monospace small">${prescribeDateHtml}</td>
                <td class="font-monospace small">${API.escapeHtml(orderNo)}</td>
                <td class="font-monospace small">${API.escapeHtml(patientNo)}</td>
                <td class="text-start">
                    <div class="fw-bold">${API.escapeHtml(r.inv_code || '')}</div>
                    <div class="small">${API.escapeHtml(r.drug_name || '')}</div>
                </td>
                <td class="fw-bold ${Number(r.quantity) < 0 ? 'text-danger' : 'text-success'}">${API.escapeHtml(String(r.quantity ?? ''))}</td>
                <td class="fw-bold text-primary">${API.escapeHtml(balText)}</td>
                <td class="small">${API.escapeHtml(r.operator_name || '-')}</td>
                <td><span class="badge ${voided ? 'bg-secondary' : 'bg-success'}">${API.escapeHtml(r.record_status || '正常')}</span></td>
                <td>
                    ${renderStatusBadge(r)}
                    ${!voided && r.sap_reason ? `<div class="small text-muted text-truncate" style="max-width:120px;" title="${API.escapeHtml(r.sap_reason)}">${API.escapeHtml(r.sap_reason)}</div>` : ''}
                </td>
                <td>${actionBtn}</td>
            </tr>
        `;
    }

    function bindRowCheckboxes() {
        document.querySelectorAll('.ctrl-hist-chk').forEach(chk => {
            chk.addEventListener('change', () => {
                const id = Number(chk.getAttribute('data-id'));
                if (chk.checked) selectedCtrlHistIds.add(id);
                else selectedCtrlHistIds.delete(id);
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
                updateSelectedCountUI();
            });
        });
    }

    function syncModeButtonsLabel() {
        const itemBtn = document.getElementById('ctrlHistModeReviewBtn');
        const listBtn = document.getElementById('ctrlHistModeListBtn');
        if (itemBtn) {
            itemBtn.textContent = '項目模式';
            itemBtn.className = ctrlHistMode === 'review'
                ? 'btn btn-danger active fw-bold'
                : 'btn btn-outline-danger fw-bold';
        }
        if (listBtn) {
            listBtn.className = ctrlHistMode === 'list'
                ? 'btn btn-danger active fw-bold'
                : 'btn btn-outline-danger fw-bold';
        }
    }

    function calcSelectedDrugSumInSegment(list) {
        if (!selectedFilterDrug) return null;
        const targetInv = String(selectedFilterDrug.inv_code || '').trim().toUpperCase();
        const targetPc = String(selectedFilterDrug.price_code || '').trim().toUpperCase();

        const matchedRows = (list || []).filter(x => {
            if (isVoidRow(x)) return false;
            const rowInv = String(x.inv_code || '').trim().toUpperCase();
            const rowPc = String(x.price_code || '').trim().toUpperCase();
            return (targetInv && rowInv === targetInv) || (targetPc && rowPc === targetPc);
        });

        const totalQty = matchedRows.reduce((acc, item) => acc + Number(item.quantity || 0), 0);
        return {
            label: selectedFilterDrug.inv_code || selectedFilterDrug.drug_name || '',
            totalQty
        };
    }

    function renderCtrlHistoryView() {
        syncModeButtonsLabel();
        const container = document.getElementById('ctrlHistContainer');
        const groupBadge = document.getElementById('ctrlHistGroupCountBadge');
        const totalBadge = document.getElementById('ctrlHistTotalBadge');
        if (!container) return;

        const station = getCurrentStationName();
        const rows = filterRows(ctrlHistRowsCache);
        if (totalBadge) totalBadge.textContent = `共 ${rows.length} 筆`;

        const tableHead = `
            <thead class="table-danger">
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
                    <th>覆核狀態</th>
                    <th>操作</th>
                </tr>
            </thead>
        `;

        if (!rows.length) {
            if (groupBadge) groupBadge.textContent = '0 分段';
            container.innerHTML = '<div class="text-center text-muted py-4 border rounded bg-white">本單位交接統計區間內查無符合條件的管制藥紀錄</div>';
            updateSelectedCountUI();
            return;
        }

        if (ctrlHistMode === 'list') {
            const sorted = [...rows].sort((a, b) => toTaipeiStr(b.created_at).localeCompare(toTaipeiStr(a.created_at)));
            if (groupBadge) groupBadge.textContent = '時間模式';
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

            if (groupBadge) groupBadge.textContent = `${orderedKeys.length} 分段`;

            container.innerHTML = orderedKeys.map((segName, idx) => {
                const rawList = groups.get(segName) || [];
                const sortedList = [...rawList].sort((a, b) => {
                    const orderCmp = compareOrderNoAsc(a, b);
                    if (orderCmp !== 0) return orderCmp;
                    return toTaipeiStr(a.created_at).localeCompare(toTaipeiStr(b.created_at));
                });

                const normalList = sortedList.filter(x => !isVoidRow(x));
                const unreviewedCount = normalList.filter(x => (x.sap_status || '').trim() !== '已覆核').length;
                const grpToken = `grp_${idx}`;
                const drugSumInfo = calcSelectedDrugSumInSegment(sortedList);
                const drugSumBadgeHtml = drugSumInfo
                    ? `<span class="badge bg-warning text-dark ms-1">${API.escapeHtml(drugSumInfo.label)} 數量總和：${API.escapeHtml(String(drugSumInfo.totalQty))}</span>`
                    : '';

                const hdrCls = segName === '非當日退藥'
                    ? 'bg-info bg-opacity-25 text-dark'
                    : 'bg-danger bg-opacity-10';

                return `
                    <div class="card mb-3 border-danger">
                        <div class="card-header ${hdrCls} d-flex flex-wrap justify-content-between align-items-center py-2 gap-2">
                            <div>
                                <strong class="text-danger me-2">${API.escapeHtml(segName)}</strong>
                                <span class="small fw-bold">正常筆數：${normalList.length} 筆（總 ${sortedList.length} 筆）｜待覆核：${unreviewedCount} 筆</span>
                                ${drugSumBadgeHtml}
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
        updateSelectedCountUI();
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
        if (kwInput) {
            kwInput.value = `${drug.inv_code}${drug.drug_name ? ` - ${drug.drug_name}` : ''}`;
        }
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

    function matchesSelectedOrKeywordDrug(r, kwUpper) {
        if (selectedFilterDrug) {
            const targetInv = String(selectedFilterDrug.inv_code || '').trim().toUpperCase();
            const targetPc = String(selectedFilterDrug.price_code || '').trim().toUpperCase();
            const targetName = String(selectedFilterDrug.drug_name || '').trim().toUpperCase();

            const rowInv = String(r.inv_code || '').trim().toUpperCase();
            const rowPc = String(r.price_code || '').trim().toUpperCase();
            const rowName = String(r.drug_name || '').trim().toUpperCase();

            const byInv = targetInv && rowInv === targetInv;
            const byPc = targetPc && rowPc === targetPc;
            const byName = !targetInv && !targetPc && targetName && rowName.includes(targetName);
            return Boolean(byInv || byPc || byName);
        }

        if (!kwUpper) return true;
        const hay = `${r.inv_code || ''} ${r.price_code || ''} ${r.drug_name || ''} ${r.patient_no || ''} ${r.prescribe_no || ''} ${r.return_no || ''} ${r.operator_name || ''} ${r.out_dept || ''} ${r.in_dept || ''} ${r.action_type || ''}`.toUpperCase();
        return hay.includes(kwUpper);
    }

    function bindCtrlDrugFuzzyFilter() {
        const { kwInput, dropdown } = ensureDrugFuzzyDropdown();
        if (!kwInput || !dropdown || kwInput.dataset.fuzzyBound === '1') return;
        kwInput.dataset.fuzzyBound = '1';

        kwInput.addEventListener('focus', () => {
            renderDrugFuzzyDropdown(kwInput.value);
        });

        kwInput.addEventListener('input', () => {
            const curVal = kwInput.value.trim();
            if (!curVal) {
                selectedFilterDrug = null;
            }
            renderDrugFuzzyDropdown(curVal);
            renderCtrlHistoryView();
        });

        kwInput.addEventListener('keydown', (e) => {
            const btns = Array.from(dropdown.querySelectorAll('button[data-idx]'));
            if (e.key === 'ArrowDown' && btns.length) {
                e.preventDefault();
                dropdown.style.display = 'block';
                drugDropdownActiveIdx = (drugDropdownActiveIdx + 1) % btns.length;
                btns.forEach((b, i) => b.classList.toggle('active', i === drugDropdownActiveIdx));
                btns[drugDropdownActiveIdx]?.scrollIntoView({ block: 'nearest' });
            } else if (e.key === 'ArrowUp' && btns.length) {
                e.preventDefault();
                dropdown.style.display = 'block';
                drugDropdownActiveIdx = (drugDropdownActiveIdx - 1 + btns.length) % btns.length;
                btns.forEach((b, i) => b.classList.toggle('active', i === drugDropdownActiveIdx));
                btns[drugDropdownActiveIdx]?.scrollIntoView({ block: 'nearest' });
            } else if (e.key === 'Enter' && dropdown.style.display !== 'none' && btns.length) {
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
            if (e.target !== kwInput && !dropdown.contains(e.target)) {
                hideDrugFuzzyDropdown();
            }
        });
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

        isBatchReviewBusy = true;
        try {
            await API.post('updateCtrlReviewStatus', {
                ids: validIds,
                review_status: reviewStatus,
                review_reason: reviewReason || '',
                operator_id: window.currentUser?.empId || '',
                operator_name: window.currentUser?.name || ''
            });
            selectedCtrlHistIds.clear();
            await window.fetchCtrlHistoryFromDB();
            await window.refreshHandoverReviewBanner?.();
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
                        <label for="swalAbnOpInput" class="form-label fw-bold mb-1">操作藥師（可輸入姓名／員編，↑↓ 選取，Enter 確認）：</label>
                        <input type="text" id="swalAbnOpInput" class="form-control form-control-sm" autocomplete="off"
                            value="${defaultOp ? API.escapeHtml(`${defaultOp.name} (${defaultOp.empId})`) : ''}"
                            placeholder="輸入員編或姓名...">
                        <div id="swalAbnOpDropdown" class="list-group position-absolute w-100 shadow" style="z-index: 2050; max-height: 160px; overflow-y: auto; display: none;"></div>
                        <div id="swalAbnOpSelected" class="text-primary fw-bold mt-1">
                            ${defaultOp ? `已選：${API.escapeHtml(defaultOp.name)} (${API.escapeHtml(defaultOp.empId)})` : '尚未選擇藥師'}
                        </div>
                    </div>
                    <div class="mb-2">
                        <label for="swalAbnPwdInput" class="form-label fw-bold mb-1">藥師密碼：</label>
                        <input type="password" id="swalAbnPwdInput" class="form-control form-control-sm" autocomplete="new-password" placeholder="請輸入登入密碼後按 Enter">
                    </div>
                    <div>
                        <label for="swalAbnReasonInput" class="form-label fw-bold text-danger mb-1">異常原因說明（不可空白）：</label>
                        <input type="text" id="swalAbnReasonInput" class="form-control form-control-sm" autocomplete="off" value="${API.escapeHtml(row.sap_reason || '')}" placeholder="請輸入異常原因">
                    </div>
                </div>
            `,
            showCancelButton: true,
            confirmButtonText: '確認標記異常',
            cancelButtonText: '取消',
            confirmButtonColor: '#f59e0b',
            focusConfirm: false,
            didOpen: () => {
                const opInput = document.getElementById('swalAbnOpInput');
                const dropEl = document.getElementById('swalAbnOpDropdown');
                const selEl = document.getElementById('swalAbnOpSelected');
                const pwdInput = document.getElementById('swalAbnPwdInput');
                const reasonInput = document.getElementById('swalAbnReasonInput');
                let matches = [];

                const chooseUser = (u) => {
                    if (!u) return;
                    selectedOp = { empId: u.empId, name: u.name };
                    opInput.value = `${u.name} (${u.empId})`;
                    if (selEl) selEl.textContent = `已選：${u.name} (${u.empId})`;
                    dropEl.style.display = 'none';
                    matches = [];
                    activeIdx = -1;
                    setTimeout(() => {
                        pwdInput?.focus();
                        pwdInput?.select();
                    }, 30);
                };

                const renderMatches = (q) => {
                    const kw = (q || '').trim().toUpperCase();
                    dropEl.innerHTML = '';
                    activeIdx = -1;
                    if (!kw) {
                        dropEl.style.display = 'none';
                        return;
                    }
                    matches = (window.realUserDB || []).filter(u =>
                        (u.empId || '').toUpperCase().includes(kw) ||
                        (u.name || '').toUpperCase().includes(kw)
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
                        btn.addEventListener('click', () => {
                            chooseUser(matches[parseInt(btn.getAttribute('data-idx'), 10)]);
                        });
                    });
                };

                opInput?.addEventListener('input', (e) => {
                    selectedOp = null;
                    if (selEl) selEl.textContent = '請從下拉清單選擇藥師';
                    renderMatches(e.target.value);
                });

                opInput?.addEventListener('keydown', (e) => {
                    const btns = Array.from(dropEl.querySelectorAll('button[data-idx]'));
                    if (e.key === 'ArrowDown' && btns.length) {
                        e.preventDefault();
                        activeIdx = (activeIdx + 1) % btns.length;
                        btns.forEach((b, i) => b.classList.toggle('active', i === activeIdx));
                    } else if (e.key === 'ArrowUp' && btns.length) {
                        e.preventDefault();
                        activeIdx = (activeIdx - 1 + btns.length) % btns.length;
                        btns.forEach((b, i) => b.classList.toggle('active', i === activeIdx));
                    } else if (e.key === 'Enter') {
                        e.preventDefault();
                        if (btns.length) {
                            chooseUser(matches[activeIdx >= 0 ? activeIdx : 0]);
                        } else if (selectedOp?.empId) {
                            pwdInput?.focus();
                            pwdInput?.select();
                        }
                    }
                });

                pwdInput?.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter') {
                        e.preventDefault();
                        reasonInput?.focus();
                        reasonInput?.select();
                    }
                });

                setTimeout(() => {
                    opInput?.focus();
                    opInput?.select();
                }, 50);
            },
            preConfirm: () => {
                const rawInput = (document.getElementById('swalAbnOpInput')?.value || '').trim();
                if (!selectedOp?.empId && rawInput) {
                    const m = rawInput.match(/\(([^)]+)\)$/);
                    const idCand = (m ? m[1] : rawInput).trim().toUpperCase();
                    const found = (window.realUserDB || []).find(u =>
                        (u.empId || '').toUpperCase() === idCand || (u.name || '').toUpperCase() === rawInput.toUpperCase()
                    );
                    if (found) selectedOp = { empId: found.empId, name: found.name };
                }

                const pwd = (document.getElementById('swalAbnPwdInput')?.value || '').trim();
                const reason = (document.getElementById('swalAbnReasonInput')?.value || '').trim();

                if (!selectedOp?.empId) {
                    Swal.showValidationMessage('請先選擇操作藥師');
                    return false;
                }
                if (!pwd) {
                    Swal.showValidationMessage('請輸入藥師密碼');
                    return false;
                }
                if (!reason) {
                    Swal.showValidationMessage('異常原因說明不可空白');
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
        const station = getCurrentStationName();
        const stTextEl = document.getElementById('ctrlHistStationText');
        if (stTextEl) {
            stTextEl.textContent = `單位：${station || '全部'}`;
        }

        const sInp = document.getElementById('ctrlHistStartDateTime');
        const eInp = document.getElementById('ctrlHistEndDateTime');
        if (sInp && eInp && (!sInp.value || !eInp.value)) {
            const baseBounds = overridePeriodBounds || extractBoundsFromHandoverDom() || {
                startStr: `${getTodayDateStr()} 00:00:00`,
                endStr: `${getTodayDateStr()} 23:59:59`
            };
            syncPeriodInputsFromBounds(baseBounds);
        }

        const { startStr, endStr, startDate, endDate } = getHandoverPeriodBounds();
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
        renderCtrlHistoryView();
    };

    window.initCtrlHistorySection = async function () {
        overridePeriodBounds = null;
        selectedCtrlHistIds.clear();
        selectedFilterDrug = null;
        const kwInput = document.getElementById('ctrlHistKeyword');
        if (kwInput) kwInput.value = '';
        const stSel = document.getElementById('ctrlHistReviewStatus');
        if (stSel) stSel.value = '待處理';
        const defaultBounds = extractBoundsFromHandoverDom() || {
            startStr: `${getTodayDateStr()} 00:00:00`,
            endStr: `${getTodayDateStr()} 23:59:59`
        };
        syncPeriodInputsFromBounds(defaultBounds);
        await window.fetchCtrlHistoryFromDB();
    };

    window.jumpToCtrlHistoryUnreviewed = async function (opts = {}) {
        overridePeriodBounds = extractBoundsFromHandoverDom(opts);
        syncPeriodInputsFromBounds(overridePeriodBounds);

        ctrlHistMode = 'review';
        selectedFilterDrug = null;
        syncModeButtonsLabel();

        const stSel = document.getElementById('ctrlHistReviewStatus');
        const typeSel = document.getElementById('ctrlHistTypeFilter');
        const kwInput = document.getElementById('ctrlHistKeyword');

        if (stSel) stSel.value = '待處理';
        if (typeSel) typeSel.value = '全部';
        if (kwInput) kwInput.value = '';
        selectedCtrlHistIds.clear();

        window.switchTab?.('ctrl-history');
        await window.fetchCtrlHistoryFromDB();
    };

    function exportCtrlHistoryCsv() {
        const rows = filterRows(ctrlHistRowsCache);
        if (!rows.length) {
            Swal.fire('無資料可匯出', '目前篩選條件下沒有紀錄', 'info');
            return;
        }
        const headers = ['時間（台灣）', '分類', '項目', '處方日期', '領藥號/退藥號', '病歷號', '藥品代碼', '藥品名稱', '數量', '結存量', '藥師', '紀錄狀態', '覆核狀態', '覆核備註'];
        const csvLines = [headers.join(',')].concat(rows.map(r => {
            const voided = isVoidRow(r);
            const balCsv = voided ? '-' : (r.balance_after ?? '-');
            return [
                toTaipeiStr(r.created_at), classifyCtrlCategory(r), r.action_type, getDisplayPrescribeDateText(r), getOrderNoText(r), getPatientNoText(r),
                r.inv_code, r.drug_name, r.quantity, balCsv, r.operator_name, r.record_status, getReviewStatusText(r), voided ? '' : r.sap_reason
            ].map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',');
        }));

        const blob = new Blob(['\uFEFF' + csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `覆核管制藥_${getCurrentStationName() || '全部'}_${getTodayDateStr()}.csv`;
        a.click();
    }

    function ensureReviewRangeButtons() {
        const nowBtn = document.getElementById('ctrlHistNowBtn');
        if (nowBtn) {
            nowBtn.textContent = '交接班至現在';
        }

        let todayBtn = document.getElementById('ctrlHistTodayBtn');
        if (!todayBtn && nowBtn?.parentElement) {
            todayBtn = document.createElement('button');
            todayBtn.type = 'button';
            todayBtn.id = 'ctrlHistTodayBtn';
            todayBtn.className = 'btn btn-sm btn-outline-primary';
            todayBtn.textContent = '本日';
            nowBtn.insertAdjacentElement('afterend', todayBtn);
        }

        if (todayBtn && todayBtn.dataset.boundToday !== '1') {
            todayBtn.dataset.boundToday = '1';
            todayBtn.addEventListener('click', async () => {
                const todayStr = getTodayDateStr();
                const bounds = {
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

    document.addEventListener('DOMContentLoaded', () => {
        bindCtrlDrugFuzzyFilter();
        syncModeButtonsLabel();
        ensureReviewRangeButtons();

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
            overridePeriodBounds = null;
            const defaultBounds = extractBoundsFromHandoverDom() || {
                startStr: `${getTodayDateStr()} 00:00:00`,
                endStr: `${getTodayDateStr()} 23:59:59`
            };
            syncPeriodInputsFromBounds(defaultBounds);
            await window.fetchCtrlHistoryFromDB();
        });

        document.getElementById('ctrlHistNowBtn')?.addEventListener('click', async () => {
            const eInp = document.getElementById('ctrlHistEndDateTime');
            if (!eInp) return;
            eInp.value = getTaipeiNowDateTimeLocalStr();
            await window.fetchCtrlHistoryFromDB();
        });

        ['ctrlHistStartDateTime', 'ctrlHistEndDateTime'].forEach(id => {
            document.getElementById(id)?.addEventListener('change', async () => {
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
            updateSelectedCountUI();
        });
        document.getElementById('ctrlHistDeselectAllBtn')?.addEventListener('click', () => {
            document.querySelectorAll('.ctrl-hist-chk').forEach(c => { c.checked = false; });
            selectedCtrlHistIds.clear();
            updateSelectedCountUI();
        });

        document.getElementById('ctrlHistBatchApproveBtn')?.addEventListener('click', () => {
            const reason = (document.getElementById('ctrlHistBatchReasonInput')?.value || '').trim();
            updateReviewStatus(Array.from(selectedCtrlHistIds), '已覆核', reason);
        });
        document.getElementById('ctrlHistBatchClearBtn')?.addEventListener('click', () => {
            updateReviewStatus(Array.from(selectedCtrlHistIds), '', '');
        });
    });
})();
