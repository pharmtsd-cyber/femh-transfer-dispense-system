// js/ctrl_query_only.js
(function () {
    let ctrlQueryRowsCache = [];
    let stationHandoversCache = [];
    let isQueryLoading = false;
    let userChangedStation = false;
    let selectedQueryDrug = null;
    let queryDrugActiveIdx = -1;

    function escapeJsSingleQuote(val) {
        return String(val ?? '')
            .replace(/\\/g, '\\\\')
            .replace(/'/g, "\\'");
    }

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

    function normalizeShiftName(raw) {
        const s = String(raw || '').trim();
        if (s === '開門班' || s === '開台交接') return '開門班';
        if (s === '交接班' || s === '換班交接') return '交接班';
        if (s === '關門班' || s === '當日結算交接') return '關門班';
        return s || '其他／未分班';
    }

    function normalizeCalendarDate(raw) {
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

    function isValidCalendarYMD(yStr, mStr, dStr) {
        const y = Number(yStr);
        const m = Number(mStr);
        const d = Number(dStr);
        if (y < 1990 || y > 2099 || m < 1 || m > 12 || d < 1 || d > 31) return false;
        const dt = new Date(Date.UTC(y, m - 1, d));
        return dt.getUTCFullYear() === y && (dt.getUTCMonth() + 1) === m && dt.getUTCDate() === d;
    }

    function extractPrescriptionDate(r) {
        const direct = normalizeCalendarDate(r?.prescribe_date);
        if (direct) return direct;

        const rawBc = String(r?.raw_barcode || '').trim();
        if (!rawBc) return '';
        const segs = rawBc.split(';').map(x => x.trim());
        for (const seg of segs.slice(1)) {
            const mTs = seg.match(/^S(\d{4})(\d{2})(\d{2})\d{4,}$/i);
            if (mTs && isValidCalendarYMD(mTs[1], mTs[2], mTs[3])) {
                return `${mTs[1]}-${mTs[2]}-${mTs[3]}`;
            }
        }
        for (const seg of segs.slice(1)) {
            const mDate = seg.match(/^S(\d{4})(\d{2})(\d{2})$/i);
            if (mDate && isValidCalendarYMD(mDate[1], mDate[2], mDate[3])) {
                return `${mDate[1]}-${mDate[2]}-${mDate[3]}`;
            }
        }
        return '';
    }

    function classifyCategory(r) {
        const cat = String(r.record_category || '').trim();
        const act = String(r.action_type || '').trim();
        if (cat === '調撥' || act.includes('調撥')) return '調撥管制藥';
        if (act.includes('退藥') || Number(r.quantity) > 0) return '退藥';
        return '調劑';
    }

    function isNonSameDayReturn(r, station) {
        if (station !== '門診藥局') return false;
        if (classifyCategory(r) !== '退藥') return false;
        const mode = String(r?.input_mode || '').trim();
        if (mode === '手動') return false;
        const isBarcode = mode === '條碼' || mode.includes('QR') || mode.includes('條碼') || Boolean(String(r?.raw_barcode || '').trim());
        if (!isBarcode) return false;
        const prescDate = extractPrescriptionDate(r);
        if (!prescDate) return false;
        const execDate = toTaipeiTimeStr(r?.created_at).substring(0, 10) || getTaipeiTodayStr();
        return prescDate !== execDate;
    }

    function formatOrderNo(r) {
        const isReturn = classifyCategory(r) === '退藥';
        const val = isReturn
            ? (r.return_no || r.prescribe_no || '')
            : (r.prescribe_no || r.return_no || '');
        return String(val || '').trim() || '-';
    }

    function compareOrderNoAsc(a, b) {
        const noA = formatOrderNo(a);
        const noB = formatOrderNo(b);
        if (noA === '-' && noB === '-') return 0;
        if (noA === '-') return 1;
        if (noB === '-') return -1;
        return noA.localeCompare(noB, undefined, { numeric: true, sensitivity: 'base' });
    }

    function formatPatientNo(r) {
        return String(r.patient_no || '').trim() || '-';
    }

    function getDisplayPrescribeDate(r) {
        const pDate = extractPrescriptionDate(r);
        if (pDate) return pDate;
        return toTaipeiTimeStr(r?.created_at).substring(0, 10) || getTaipeiTodayStr() || '-';
    }

    function renderPrescribeDateHtml(r) {
        const displayDate = getDisplayPrescribeDate(r);
        if (!displayDate || displayDate === '-') return '-';
        const pDate = extractPrescriptionDate(r);
        const execDate = toTaipeiTimeStr(r?.created_at).substring(0, 10) || getTaipeiTodayStr();
        if (pDate && pDate !== execDate) {
            return `<span class="badge bg-info text-dark">${API.escapeHtml(displayDate)}</span>`;
        }
        return API.escapeHtml(displayDate);
    }

    function formatSignedNum(val) {
        const n = Number(val ?? 0);
        return n > 0 ? `+${n}` : `${n}`;
    }

    function calcSignedDelta(r, station) {
        if (r?.record_status === '已作廢') return 0;
        const cat = String(r?.record_category || '').trim();
        const rawQty = Number(r?.quantity ?? 0);
        if (cat === '調撥') {
            const absQ = Math.abs(rawQty);
            const outD = String(r?.out_dept || '').trim();
            const inD = String(r?.in_dept || '').trim();
            if (inD === station && outD !== station) return absQ;
            if (outD === station && inD !== station) return -absQ;
            return 0;
        }
        return rawQty;
    }

    function computeSelectedDrugStats(rows, station) {
        let total = 0;
        let transfer = 0;
        let usageExclTransfer = 0;
        let nonSameDayReturn = 0;

        (rows || []).forEach(r => {
            if (r?.record_status === '已作廢') return;
            const delta = calcSignedDelta(r, station);
            total += delta;
            if (String(r?.record_category || '').trim() === '調撥') {
                transfer += delta;
            } else if (isNonSameDayReturn(r, station)) {
                nonSameDayReturn += delta;
            } else {
                usageExclTransfer += delta;
            }
        });

        return { total, transfer, usageExclTransfer, nonSameDayReturn };
    }

    // 覆核狀態僅認「已覆核」、「異常」；其餘皆為「待處理」
    function getReviewStatus(r) {
        if (r?.record_status === '已作廢') return '免覆核';
        const raw = String(r?.review_status ?? '').trim();
        if (raw === '已覆核' || raw === '異常') return raw;
        return '待處理';
    }

    // SAP 狀態僅認「已入SAP」、「未入SAP」；其餘皆為「待處理」
    function getSapStatus(r) {
        if (r?.record_status === '已作廢') return '已作廢';
        const raw = String(r?.sap_status ?? '').trim();
        if (raw === '已入SAP' || raw === '未入SAP') return raw;
        return '待處理';
    }

    function renderReviewBadgeHtml(r) {
        if (r.record_status === '已作廢') {
            return '<span class="badge bg-light text-muted border">免覆核</span>';
        }
        const st = getReviewStatus(r);
        if (st === '已覆核') {
            return '<span class="badge bg-success">已覆核</span>';
        }
        if (st === '異常') {
            const title = r.review_reason ? ` title="${API.escapeHtml(r.review_reason)}"` : '';
            return `<span class="badge bg-warning text-dark"${title}>異常</span>`;
        }
        return '<span class="badge bg-secondary">待處理</span>';
    }

    function hasModifiedOrVoidRecord(r) {
        if (!r) return false;
        if (r.record_status === '已作廢') return true;
        if (String(r.updated_at || '').trim() !== '') return true;
        if (String(r.void_reason || '').trim() !== '' || String(r.void_name || '').trim() !== '') return true;
        if (String(r.review_status || '').trim() !== '' || String(r.review_reason || '').trim() !== '' || String(r.reviewed_at || '').trim() !== '') return true;
        if (String(r.sap_status || '').trim() !== '' || String(r.sap_reason || '').trim() !== '' || String(r.sap_updated_at || '').trim() !== '') return true;
        return false;
    }

    function getSingleQueryDateInput() {
        return document.getElementById('ctrlQueryDateInput')
            || document.getElementById('ctrlQueryStartDate')
            || document.getElementById('ctrlQueryEndDate');
    }

    function syncSingleQueryDateInputs(dateStr) {
        const sEl = document.getElementById('ctrlQueryStartDate');
        const eEl = document.getElementById('ctrlQueryEndDate');
        const singleEl = document.getElementById('ctrlQueryDateInput');
        if (singleEl) singleEl.value = dateStr;
        if (sEl) sEl.value = dateStr;
        if (eEl) {
            eEl.value = dateStr;
            if (!singleEl) eEl.classList.add('hidden');
        }
    }

    function applyDefaultCtrlQueryStation(force = false) {
        const sel = document.getElementById('ctrlQueryStationFilter');
        if (!sel) return;
        if (!force && userChangedStation) return;

        const loginStation = String(
            window.currentUser?.station || document.getElementById('stationSelect')?.value || ''
        ).trim();

        if (!loginStation) {
            sel.value = '全部';
            return;
        }

        const exists = Array.from(sel.options).some(opt => opt.value === loginStation);
        if (!exists) {
            const opt = document.createElement('option');
            opt.value = loginStation;
            opt.textContent = loginStation;
            sel.appendChild(opt);
        }

        sel.value = loginStation;
    }

    function ensureQueryPrintAndSortControls() {
        const csvBtn = document.getElementById('ctrlQueryDownloadCsvBtn');
        if (csvBtn) {
            csvBtn.classList.add('hidden');
            csvBtn.style.display = 'none';
        }

        const searchBtn = document.getElementById('ctrlQuerySearchBtn');
        let printBtn = document.getElementById('ctrlQueryPrintBtn');
        if (!printBtn && searchBtn?.parentElement) {
            printBtn = document.createElement('button');
            printBtn.type = 'button';
            printBtn.id = 'ctrlQueryPrintBtn';
            printBtn.className = 'btn btn-sm btn-outline-dark';
            printBtn.textContent = '列印';
            searchBtn.insertAdjacentElement('afterend', printBtn);
        }
        if (printBtn && printBtn.dataset.boundPrint !== '1') {
            printBtn.dataset.boundPrint = '1';
            printBtn.addEventListener('click', () => window.print());
        }

        const kwInp = document.getElementById('ctrlQueryKeyword');
        if (kwInp && !document.getElementById('ctrlQuerySortFieldSelect') && kwInp.parentElement) {
            const sortWrap = document.createElement('div');
            sortWrap.className = 'd-flex align-items-center gap-1 mt-2';
            sortWrap.innerHTML = `
                <span class="small text-muted">排序：</span>
                <select id="ctrlQuerySortFieldSelect" class="form-select form-select-sm" style="width: 120px;">
                    <option value="time">依時間</option>
                    <option value="order_no">依領藥號</option>
                </select>
                <select id="ctrlQuerySortDirSelect" class="form-select form-select-sm" style="width: 100px;">
                    <option value="asc">由小到大</option>
                    <option value="desc">由大到小</option>
                </select>
            `;
            kwInp.parentElement.appendChild(sortWrap);

            document.getElementById('ctrlQuerySortFieldSelect')?.addEventListener('change', renderQueryView);
            document.getElementById('ctrlQuerySortDirSelect')?.addEventListener('change', renderQueryView);
        }
    }

    function ensureDrugDropdown() {
        const kwInp = document.getElementById('ctrlQueryKeyword');
        if (!kwInp) return { kwInp: null, dropdown: null };

        const parent = kwInp.parentElement;
        if (parent && getComputedStyle(parent).position === 'static') {
            parent.style.position = 'relative';
        }

        let dropdown = document.getElementById('ctrlQueryDrugDropdown');
        if (!dropdown && parent) {
            dropdown = document.createElement('div');
            dropdown.id = 'ctrlQueryDrugDropdown';
            dropdown.className = 'list-group position-absolute w-100 shadow';
            dropdown.style.cssText = 'z-index: 1060; max-height: 220px; overflow-y: auto; display: none; top: 100%; left: 0;';
            parent.appendChild(dropdown);
        }
        return { kwInp, dropdown };
    }

    function hideDrugDropdown() {
        const dropdown = document.getElementById('ctrlQueryDrugDropdown');
        if (dropdown) {
            dropdown.style.display = 'none';
            dropdown.innerHTML = '';
        }
        queryDrugActiveIdx = -1;
    }

    function getDrugCandidates() {
        const raw = [
            ...(Array.isArray(window.allCtrlDrugsDB) ? window.allCtrlDrugsDB : []),
            ...(Array.isArray(window.ctrlDrugDB) ? window.ctrlDrugDB : [])
        ];
        const map = new Map();
        raw.forEach(d => {
            if (!d) return;
            const inv = String(d.inv_code || '').trim();
            const pc = String(d.price_code || '').trim();
            const name = String(d.drug_name || '').trim();
            const key = (inv || pc || name).toUpperCase();
            if (!key) return;
            if (!map.has(key)) {
                map.set(key, { inv_code: inv, price_code: pc, drug_name: name });
            }
        });
        return Array.from(map.values()).sort((a, b) =>
            String(a.inv_code || a.price_code || '').localeCompare(String(b.inv_code || b.price_code || ''), undefined, { numeric: true, sensitivity: 'base' })
        );
    }

    function selectQueryDrug(drug) {
        const kwInp = document.getElementById('ctrlQueryKeyword');
        if (!drug) return;
        selectedQueryDrug = drug;
        if (kwInp) {
            kwInp.value = `${drug.inv_code || drug.price_code}${drug.drug_name ? ` - ${drug.drug_name}` : ''}`;
        }
        hideDrugDropdown();
        renderQueryView();
    }

    function renderDrugDropdown(queryText) {
        const { dropdown } = ensureDrugDropdown();
        if (!dropdown) return;

        const q = String(queryText || '').trim().toUpperCase();
        const list = getDrugCandidates();
        const matched = q
            ? list.filter(d =>
                String(d.inv_code || '').toUpperCase().includes(q) ||
                String(d.price_code || '').toUpperCase().includes(q) ||
                String(d.drug_name || '').toUpperCase().includes(q)
            ).slice(0, 25)
            : list.slice(0, 25);

        queryDrugActiveIdx = -1;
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

        queryDrugActiveIdx = 0;
        dropdown.style.display = 'block';

        dropdown.querySelectorAll('button[data-idx]').forEach(btn => {
            btn.addEventListener('mousedown', (e) => {
                e.preventDefault();
                const i = parseInt(btn.getAttribute('data-idx'), 10);
                if (matched[i]) selectQueryDrug(matched[i]);
            });
        });
    }

    function renderSelectedDrugStats(rows, station) {
        const container = document.getElementById('ctrlQueryContainer');
        if (!container) return;

        let statsBox = document.getElementById('ctrlQuerySelectedDrugStatsBox');
        if (!statsBox) {
            statsBox = document.createElement('div');
            statsBox.id = 'ctrlQuerySelectedDrugStatsBox';
            statsBox.className = 'border rounded p-3 bg-light mb-3 hidden';
            container.parentElement?.insertBefore(statsBox, container);
        }

        if (!selectedQueryDrug) {
            statsBox.classList.add('hidden');
            statsBox.innerHTML = '';
            return;
        }

        const stats = computeSelectedDrugStats(rows, station);
        statsBox.classList.remove('hidden');
        statsBox.innerHTML = `
            <div class="d-flex flex-wrap justify-content-between align-items-center mb-2">
                <div>
                    <span class="badge bg-danger me-2">已選藥品</span>
                    <strong>${API.escapeHtml(selectedQueryDrug.inv_code || selectedQueryDrug.price_code || '')}</strong>
                    ${selectedQueryDrug.drug_name ? ` - ${API.escapeHtml(selectedQueryDrug.drug_name)}` : ''}
                </div>
                <span class="small text-muted">排除已作廢</span>
            </div>
            <div class="row g-2 text-center">
                <div class="col-6 col-md-3">
                    <div class="border rounded p-2 bg-white">
                        <div class="small text-muted">總合計</div>
                        <div class="fw-bold font-monospace">${API.escapeHtml(formatSignedNum(stats.total))}</div>
                    </div>
                </div>
                <div class="col-6 col-md-3">
                    <div class="border rounded p-2 bg-white">
                        <div class="small text-muted">調撥量</div>
                        <div class="fw-bold font-monospace text-primary">${API.escapeHtml(formatSignedNum(stats.transfer))}</div>
                    </div>
                </div>
                <div class="col-6 col-md-3">
                    <div class="border rounded p-2 bg-white">
                        <div class="small text-muted">耗用量（排除調撥）</div>
                        <div class="fw-bold font-monospace text-danger">${API.escapeHtml(formatSignedNum(stats.usageExclTransfer))}</div>
                    </div>
                </div>
                <div class="col-6 col-md-3">
                    <div class="border rounded p-2 bg-white">
                        <div class="small text-muted">非當日退藥</div>
                        <div class="fw-bold font-monospace text-info text-dark">${API.escapeHtml(formatSignedNum(stats.nonSameDayReturn))}</div>
                    </div>
                </div>
            </div>
        `;
    }

    window.openCtrlQueryDetailModal = async function (txId) {
        const r = ctrlQueryRowsCache.find(item => String(item.id) === String(txId));
        if (!r) return;

        const createdTp = toTaipeiTimeStr(r.created_at);
        const updatedTp = toTaipeiTimeStr(r.updated_at || '');
        const revSt = getReviewStatus(r);
        const revNote = String(r.review_reason || '').trim();
        const revUser = String(r.reviewed_by_name || r.reviewed_by_id || '').trim();
        const revTime = toTaipeiTimeStr(r.reviewed_at || '');

        const sapSt = getSapStatus(r);
        const sapNote = String(r.sap_reason || '').trim();
        const sapUser = String(r.sap_updated_by_name || r.sap_updated_by_id || '').trim();
        const sapTime = toTaipeiTimeStr(r.sap_updated_at || '');

        await Swal.fire({
            title: '管制藥紀錄異動／作廢明細',
            html: `
                <div class="text-start small">
                    <div class="mb-1"><strong>藥品：</strong>${API.escapeHtml(r.inv_code || '')} - ${API.escapeHtml(r.drug_name || '')}</div>
                    <div class="mb-1"><strong>建立時間：</strong><span class="font-monospace">${API.escapeHtml(createdTp || '-')}</span></div>
                    <div class="mb-1"><strong>紀錄狀態：</strong>${API.escapeHtml(r.record_status || '正常')}｜<strong>數量：</strong>${API.escapeHtml(String(r.quantity ?? '-'))}｜<strong>建立藥師：</strong>${API.escapeHtml(r.operator_name || '-')}</div>
                    <div class="mb-1"><strong>異動／編輯時間：</strong><span class="font-monospace">${API.escapeHtml(updatedTp || '-')}</span></div>
                    <div class="mb-2"><strong>作廢人員／理由：</strong>${API.escapeHtml(r.void_name || '-')}${r.void_emp_id ? ` (${API.escapeHtml(r.void_emp_id)})` : ''}｜${API.escapeHtml(r.void_reason || '-')}</div>
                    <hr class="my-2">
                    <div class="mb-1"><strong>覆核狀態/Note：</strong>${API.escapeHtml(revSt)}${revNote ? `｜<span class="text-danger">${API.escapeHtml(revNote)}</span>` : ''}</div>
                    <div class="mb-2"><strong>覆核人／時間：</strong>${API.escapeHtml(revUser || '-')}${revTime ? `｜<span class="font-monospace text-muted">${API.escapeHtml(revTime)}</span>` : ''}</div>
                    <div class="mb-1"><strong>SAP狀態/Note：</strong>${API.escapeHtml(sapSt)}${sapNote ? `｜<span class="text-primary">${API.escapeHtml(sapNote)}</span>` : ''}</div>
                    <div class="mb-1"><strong>操作人／時間：</strong>${API.escapeHtml(sapUser || '-')}${sapTime ? `｜<span class="font-monospace text-muted">${API.escapeHtml(sapTime)}</span>` : ''}</div>
                    ${r.remark ? `<div class="mt-2 text-muted"><strong>其他備註：</strong>${API.escapeHtml(r.remark)}</div>` : ''}
                </div>
            `,
            confirmButtonText: '關閉'
        });
    };

    window.jumpToHandoverDetailFromQuery = function (handoverId) {
        if (!handoverId) return;
        if (typeof window.openHandoverDetailById === 'function') {
            window.openHandoverDetailById(handoverId);
            return;
        }
        window.switchTab?.('ctrl-handover');
    };

    function resolveShiftSegmentInfoForRow(r, handovers) {
        const ts = toTaipeiTimeStr(r.created_at);
        if (!ts) return { seg: '其他／未分班', handoverId: '' };

        const validHos = (handovers || [])
            .filter(h => h && String(h.check_status || '').trim() !== '已作廢')
            .map(h => ({
                id: String(h.id || '').trim(),
                shift: normalizeShiftName(h.shift_type),
                start: toTaipeiTimeStr(h.period_start || h.created_at),
                end: toTaipeiTimeStr(h.locked_end || h.created_at)
            }))
            .filter(h => ['開門班', '交接班', '關門班'].includes(h.shift));

        const matched = validHos.find(h => {
            if (h.start && ts < h.start) return false;
            if (h.end && ts > h.end) return false;
            return true;
        });

        return matched
            ? { seg: matched.shift, handoverId: matched.id }
            : { seg: '其他／未分班', handoverId: '' };
    }

    function getFilteredQueryRows() {
        const stationFilter = document.getElementById('ctrlQueryStationFilter')?.value || '全部';
        const typeFilter = document.getElementById('ctrlQueryTypeFilter')?.value || '全部';
        const kw = (document.getElementById('ctrlQueryKeyword')?.value || '').trim().toUpperCase();
        const revFilter = document.getElementById('ctrlQueryReviewStatus')?.value || '全部';
        const targetDate = (getSingleQueryDateInput()?.value || getTaipeiTodayStr()).trim();

        return (ctrlQueryRowsCache || []).filter(r => {
            if (targetDate) {
                const rowDate = toTaipeiTimeStr(r.created_at).substring(0, 10);
                if (rowDate !== targetDate) return false;
            }

            if (stationFilter !== '全部') {
                const st = String(r.station || '').trim();
                const outD = String(r.out_dept || '').trim();
                const inD = String(r.in_dept || '').trim();
                if (st !== stationFilter && outD !== stationFilter && inD !== stationFilter) return false;
            }

            const cat = classifyCategory(r);
            if (typeFilter !== '全部' && cat !== typeFilter) return false;

            const stText = getReviewStatus(r);
            if (revFilter !== '全部') {
                if (r.record_status === '已作廢') return false;
                if (stText !== revFilter) return false;
            }

            if (selectedQueryDrug) {
                const targetInv = String(selectedQueryDrug.inv_code || '').trim().toUpperCase();
                const targetPc = String(selectedQueryDrug.price_code || '').trim().toUpperCase();
                const targetName = String(selectedQueryDrug.drug_name || '').trim().toUpperCase();
                const rowInv = String(r.inv_code || '').trim().toUpperCase();
                const rowPc = String(r.price_code || '').trim().toUpperCase();
                const rowName = String(r.drug_name || '').trim().toUpperCase();
                const matchDrug = (targetInv && rowInv === targetInv)
                    || (targetPc && rowPc === targetPc)
                    || (!targetInv && !targetPc && targetName && rowName.includes(targetName));
                if (!matchDrug) return false;
            } else if (kw) {
                const hay = `${r.inv_code || ''} ${r.price_code || ''} ${r.drug_name || ''} ${r.prescribe_no || ''} ${r.return_no || ''} ${r.patient_no || ''} ${r.operator_name || ''} ${r.station || ''} ${r.out_dept || ''} ${r.in_dept || ''} ${r.action_type || ''}`.toUpperCase();
                if (!hay.includes(kw)) return false;
            }

            return true;
        });
    }

    function sortQuerySegmentRows(list) {
        const field = document.getElementById('ctrlQuerySortFieldSelect')?.value || 'order_no';
        const dir = (document.getElementById('ctrlQuerySortDirSelect')?.value || 'asc') === 'desc' ? -1 : 1;
    
        return [...(list || [])].sort((a, b) => {
            if (field === 'order_no') {
                const cmp = compareOrderNoAsc(a, b);
                if (cmp !== 0) return cmp * dir;
            }
            return toTaipeiTimeStr(a.created_at).localeCompare(toTaipeiTimeStr(b.created_at)) * dir;
        });
    }

    function renderQueryRowHtml(r) {
        const voided = r.record_status === '已作廢';
        const cat = classifyCategory(r);
        const workItemText = String(r.action_type || '').trim();
        const workItemHtml = workItemText
            ? `<div class="small text-dark mt-1">${API.escapeHtml(workItemText)}</div>`
            : '';

        const stationInfo = cat === '調撥管制藥'
            ? `${API.escapeHtml(r.out_dept || '-')} ➔ ${API.escapeHtml(r.in_dept || '-')}`
            : API.escapeHtml(r.station || '-');
        const balText = voided
            ? '-'
            : (r.balance_after !== null && r.balance_after !== undefined && r.balance_after !== ''
                ? String(r.balance_after)
                : '-');
        const dateHtml = renderPrescribeDateHtml(r);

        const detailBtnHtml = hasModifiedOrVoidRecord(r)
            ? `<button type="button" class="btn btn-sm btn-outline-secondary py-0 px-1 ms-1" onclick="openCtrlQueryDetailModal('${escapeJsSingleQuote(r.id)}')">詳細</button>`
            : '';

        return `
            <tr class="${voided ? 'table-light text-muted text-decoration-line-through' : ''}">
                <td class="font-monospace small">${API.escapeHtml(toTaipeiTimeStr(r.created_at))}</td>
                <td class="small">${stationInfo}</td>
                <td>
                    <span class="badge bg-danger">${API.escapeHtml(cat)}</span>
                    ${workItemHtml}
                </td>
                <td class="font-monospace small">${dateHtml}</td>
                <td class="font-monospace small">${API.escapeHtml(formatOrderNo(r))}</td>
                <td class="font-monospace small">${API.escapeHtml(formatPatientNo(r))}</td>
                <td class="text-start">
                    <div class="fw-bold">${API.escapeHtml(r.inv_code || '')}</div>
                    <div class="small">${API.escapeHtml(r.drug_name || '')}</div>
                </td>
                <td class="fw-bold">${API.escapeHtml(String(r.quantity ?? ''))}</td>
                <td class="fw-bold text-primary">${API.escapeHtml(balText)}</td>
                <td class="small">${API.escapeHtml(r.operator_name || '-')}</td>
                <td>
                    <span class="badge ${voided ? 'bg-secondary' : 'bg-success'}">${API.escapeHtml(r.record_status || '正常')}</span>
                    ${detailBtnHtml}
                </td>
                <td>${renderReviewBadgeHtml(r)}</td>
            </tr>
        `;
    }

    function renderQueryView() {
        ensureQueryPrintAndSortControls();
        const container = document.getElementById('ctrlQueryContainer');
        const groupBadge = document.getElementById('ctrlQueryGroupCountBadge');
        const totalBadge = document.getElementById('ctrlQueryTotalBadge');
        if (!container) return;

        const stationFilter = document.getElementById('ctrlQueryStationFilter')?.value || '全部';
        const activeStation = stationFilter !== '全部'
            ? stationFilter
            : String(window.currentUser?.station || document.getElementById('stationSelect')?.value || '').trim();

        const rows = getFilteredQueryRows();
        renderSelectedDrugStats(rows, activeStation);

        if (totalBadge) totalBadge.textContent = `共 ${rows.length} 筆`;

        if (!rows.length) {
            if (groupBadge) groupBadge.textContent = '0 班別段';
            container.innerHTML = '<div class="text-center text-muted py-4 border rounded bg-light">查無符合條件的管制藥紀錄</div>';
            return;
        }

        const order = ['開門班', '交接班', '關門班', '其他／未分班'];
        const buckets = {};
        const bucketHandoverIds = {};
        rows.forEach(r => {
            const info = resolveShiftSegmentInfoForRow(r, stationHandoversCache);
            const seg = info.seg;
            if (!buckets[seg]) buckets[seg] = [];
            buckets[seg].push(r);
            if (!bucketHandoverIds[seg] && info.handoverId) {
                bucketHandoverIds[seg] = info.handoverId;
            }
        });

        const activeSegments = order.filter(k => buckets[k] && buckets[k].length > 0);
        if (groupBadge) groupBadge.textContent = `${activeSegments.length} 班別段`;

        const tableHead = `
            <thead class="table-danger">
                <tr>
                    <th>時間（台灣）</th>
                    <th>單位／流向</th>
                    <th>作業類別</th>
                    <th>處方日期</th>
                    <th>領藥號/退藥號</th>
                    <th>病歷號</th>
                    <th>藥品</th>
                    <th>數量</th>
                    <th>結存量</th>
                    <th>藥師</th>
                    <th>紀錄狀態</th>
                    <th>覆核狀態</th>
                </tr>
            </thead>
        `;

        container.innerHTML = activeSegments.map(seg => {
            const list = sortQuerySegmentRows(buckets[seg] || []);
            const normalList = list.filter(x => x.record_status !== '已作廢');
            const hdrCls = seg === '開門班'
                ? 'bg-success bg-opacity-10 text-success'
                : (seg === '交接班'
                    ? 'bg-primary bg-opacity-10 text-primary'
                    : (seg === '關門班' ? 'bg-dark bg-opacity-10 text-dark' : 'bg-secondary bg-opacity-10 text-secondary'));

            const hoId = bucketHandoverIds[seg] || '';
            const jumpBtnHtml = hoId
                ? `<button type="button" class="btn btn-sm btn-outline-danger py-0 px-2 fw-bold" onclick="jumpToHandoverDetailFromQuery('${escapeJsSingleQuote(hoId)}')">查看交接班(詳細)</button>`
                : '';

            return `
                <div class="card mb-3 border-danger">
                    <div class="card-header ${hdrCls} d-flex flex-wrap justify-content-between align-items-center py-2 gap-2">
                        <div class="d-flex align-items-center gap-2">
                            <strong>${API.escapeHtml(seg)}</strong>
                            ${jumpBtnHtml}
                        </div>
                        <span class="small fw-bold">正常筆數：${normalList.length} 筆（總 ${list.length} 筆）</span>
                    </div>
                    <div class="table-responsive">
                        <table class="table table-bordered table-hover table-sm text-center align-middle mb-0">
                            ${tableHead}
                            <tbody>${list.map(renderQueryRowHtml).join('')}</tbody>
                        </table>
                    </div>
                </div>
            `;
        }).join('');
    }

    window.fetchCtrlQueryOnlyFromDB = async function () {
        if (isQueryLoading) return;
        applyDefaultCtrlQueryStation(false);
        ensureQueryPrintAndSortControls();

        const today = getTaipeiTodayStr();
        const dateInp = getSingleQueryDateInput();
        const targetDate = (dateInp?.value || today).trim();
        syncSingleQueryDateInputs(targetDate);

        const stationFilter = document.getElementById('ctrlQueryStationFilter')?.value || '全部';
        const hoStation = stationFilter !== '全部'
            ? stationFilter
            : (window.currentUser?.station || document.getElementById('stationSelect')?.value || '').trim();

        isQueryLoading = true;
        try {
            const [rows, hoList] = await Promise.all([
                API.get('getTransactions', {
                    startDate: targetDate,
                    endDate: targetDate,
                    category: '全部',
                    isCtrl: '1'
                }),
                hoStation ? API.get('getHandovers', { station: hoStation }).catch(() => []) : Promise.resolve([])
            ]);
            ctrlQueryRowsCache = Array.isArray(rows) ? rows : [];
            stationHandoversCache = Array.isArray(hoList) ? hoList : [];
            renderQueryView();
        } catch (err) {
            console.warn('查詢管制藥紀錄失敗:', err);
        } finally {
            isQueryLoading = false;
        }
    };

    window.initCtrlQueryOnlySection = async function () {
        applyDefaultCtrlQueryStation(true);
        ensureQueryPrintAndSortControls();
        selectedQueryDrug = null;
        const kwInp = document.getElementById('ctrlQueryKeyword');
        if (kwInp) kwInp.value = '';
        syncSingleQueryDateInputs(getTaipeiTodayStr());
        await window.fetchCtrlQueryOnlyFromDB();
    };

    document.addEventListener('DOMContentLoaded', () => {
        applyDefaultCtrlQueryStation(false);
        ensureQueryPrintAndSortControls();

        const kwInp = document.getElementById('ctrlQueryKeyword');
        const { dropdown } = ensureDrugDropdown();

        document.getElementById('ctrlQuerySearchBtn')?.addEventListener('click', window.fetchCtrlQueryOnlyFromDB);
        getSingleQueryDateInput()?.addEventListener('change', (e) => {
            const val = (e.target.value || getTaipeiTodayStr()).trim();
            syncSingleQueryDateInputs(val);
            window.fetchCtrlQueryOnlyFromDB();
        });

        kwInp?.addEventListener('focus', () => {
            renderDrugDropdown(kwInp.value);
        });

        kwInp?.addEventListener('input', () => {
            const curVal = kwInp.value.trim();
            if (!curVal) selectedQueryDrug = null;
            renderDrugDropdown(curVal);
            renderQueryView();
        });

        kwInp?.addEventListener('keydown', (e) => {
            const btns = Array.from(dropdown?.querySelectorAll('button[data-idx]') || []);
            if (e.key === 'ArrowDown' && btns.length) {
                e.preventDefault();
                dropdown.style.display = 'block';
                queryDrugActiveIdx = (queryDrugActiveIdx + 1) % btns.length;
                btns.forEach((b, i) => b.classList.toggle('active', i === queryDrugActiveIdx));
                btns[queryDrugActiveIdx]?.scrollIntoView({ block: 'nearest' });
            } else if (e.key === 'ArrowUp' && btns.length) {
                e.preventDefault();
                dropdown.style.display = 'block';
                queryDrugActiveIdx = (queryDrugActiveIdx - 1 + btns.length) % btns.length;
                btns.forEach((b, i) => b.classList.toggle('active', i === queryDrugActiveIdx));
                btns[queryDrugActiveIdx]?.scrollIntoView({ block: 'nearest' });
            } else if (e.key === 'Enter' && dropdown && dropdown.style.display !== 'none' && btns.length) {
                e.preventDefault();
                const q = kwInp.value.trim().toUpperCase();
                const list = getDrugCandidates();
                const matched = q
                    ? list.filter(d =>
                        String(d.inv_code || '').toUpperCase().includes(q) ||
                        String(d.price_code || '').toUpperCase().includes(q) ||
                        String(d.drug_name || '').toUpperCase().includes(q)
                    ).slice(0, 25)
                    : list.slice(0, 25);
                const target = matched[queryDrugActiveIdx >= 0 ? queryDrugActiveIdx : 0];
                if (target) selectQueryDrug(target);
            } else if (e.key === 'Escape') {
                hideDrugDropdown();
            }
        });

        document.addEventListener('click', (e) => {
            if (kwInp && dropdown && e.target !== kwInp && !dropdown.contains(e.target)) {
                hideDrugDropdown();
            }
        });

        document.getElementById('ctrlQueryStationFilter')?.addEventListener('change', () => {
            userChangedStation = true;
            window.fetchCtrlQueryOnlyFromDB();
        });

        ['ctrlQueryTypeFilter', 'ctrlQueryReviewStatus'].forEach(id => {
            document.getElementById(id)?.addEventListener('change', renderQueryView);
        });
    });
})();
