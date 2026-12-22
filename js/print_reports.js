// js/print_reports.js
(function () {
    let pendingReportDateRange = null;

    function compareDrugCode(a, b) {
        const codeA = String(a?.inv_code || a?.drug_code || a?.price_code || '').trim().toUpperCase();
        const codeB = String(b?.inv_code || b?.drug_code || b?.price_code || '').trim().toUpperCase();
        return codeA.localeCompare(codeB, undefined, { numeric: true, sensitivity: 'base' });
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
        const m = s.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})/);
        if (m) return `${m[1]} ${m[2]}`;
        return s.replace('T', ' ').substring(0, 19);
    }

    function getCurrentStationName() {
        return (
            window.currentUser?.station ||
            document.getElementById('stationSelect')?.value ||
            ''
        ).trim();
    }

    function escapeHtmlText(v) {
        if (window.API && typeof window.API.escapeHtml === 'function') {
            return window.API.escapeHtml(v);
        }
        return String(v ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function triggerCsvDownload(filename, headers, rows) {
        if (window.API && typeof window.API.downloadCSV === 'function') {
            window.API.downloadCSV(filename, headers, rows);
            return;
        }
        const escCell = (val) => `"${String(val ?? '').replace(/"/g, '""')}"`;
        const lines = [headers.map(escCell).join(',')].concat(
            (rows || []).map(r => r.map(escCell).join(','))
        );
        const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    function getReviewStatusText(r) {
        if (r?.record_status === '已作廢') return '免覆核';
        const raw = String(r?.review_status ?? '').trim();
        if (raw === '已覆核' || raw === '異常') return raw;
        return '待處理';
    }

    function getSapStatusText(r) {
        if (r?.record_status === '已作廢') return '已作廢';
        const raw = String(r?.sap_status ?? '').trim();
        if (raw === '已入SAP' || raw === '未入SAP') return raw;
        return '待處理';
    }

    function getRecordEffectiveTime(rec) {
        if (!rec) return '';
        return toTaipeiTimeStr(rec.locked_end || rec.completed_at || rec.created_at || '');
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
        const dates = [];
        for (let cur = sMs; cur <= eMs; cur += 86400 * 1000) {
            dates.push(formatUtcMsToDateStr(cur));
        }
        return dates;
    }

    function resolveUserNameById(empId) {
        const target = String(empId || '').trim().toUpperCase();
        if (!target || !Array.isArray(window.realUserDB)) return '';
        const hit = window.realUserDB.find(
            u => String(u.user_id || u.empId || '').trim().toUpperCase() === target
        );
        return hit ? String(hit.name || '').trim() : '';
    }

    // 限制日期選擇器不可超過台北今日
    function enforceDateInputMaxToday() {
        const today = getTaipeiTodayStr();
        ['ctrlPrintStartDate', 'ctrlPrintEndDate'].forEach(id => {
            const el = document.getElementById(id);
            if (!el) return;
            el.setAttribute('max', today);
            if (el.value && el.value > today) {
                el.value = today;
            }
        });
    }

    function classifyTxInOut(tx, station) {
        const cat = String(tx.record_category || '').trim();
        const act = String(tx.action_type || '').trim();
        const rawQ = Number(tx.quantity || 0);
        const absQ = Math.abs(rawQ);

        if (cat === '調撥' || act.includes('調撥') || act === '管針調還') {
            const outD = String(tx.out_dept || '').trim();
            const inD = String(tx.in_dept || '').trim();
            if (inD === station && outD !== station) return { inQty: absQ, outQty: 0, delta: absQ, isReturn: false };
            if (outD === station && inD !== station) return { inQty: 0, outQty: absQ, delta: -absQ, isReturn: false };
            return { inQty: 0, outQty: 0, delta: 0, isReturn: false };
        }

        if (cat === '調劑' || cat === '退藥') {
            if ((tx.station || '').trim() !== station) {
                return { inQty: 0, outQty: 0, delta: 0, isReturn: false };
            }
            const isReturn = cat === '退藥' || act.includes('退藥') || rawQ > 0;
            return isReturn
                ? { inQty: absQ, outQty: 0, delta: absQ, isReturn: true }
                : { inQty: 0, outQty: absQ, delta: -absQ, isReturn: false };
        }

        return { inQty: 0, outQty: 0, delta: 0, isReturn: false };
    }

    // 依報表單位（station）與當日有效交易歷程計算入庫、出庫與當日結存
    function buildDaySummaryForStation(invUpper, dayStr, station, dayTxList, openingBalance, realtimeBalOverride = null) {
        let inSum = 0;
        let outSum = 0;
        let running = Number(openingBalance || 0);

        const sortedDayTx = [...(dayTxList || [])]
            .filter(t => String(t.inv_code || '').trim().toUpperCase() === invUpper)
            .sort((a, b) => {
                const tCmp = toTaipeiTimeStr(a.created_at).localeCompare(toTaipeiTimeStr(b.created_at));
                if (tCmp !== 0) return tCmp;
                return Number(a.id || 0) - Number(b.id || 0);
            });

        const txWithBalance = sortedDayTx.map(t => {
            const io = classifyTxInOut(t, station);
            inSum += io.inQty;
            outSum += io.outQty;
            running += io.delta;
            return {
                ...t,
                stationBalanceAfter: running
            };
        });

        const closingQty = (realtimeBalOverride !== null && realtimeBalOverride !== undefined && !isNaN(Number(realtimeBalOverride)))
            ? Number(realtimeBalOverride)
            : running;

        return {
            openingBalance: Number(openingBalance || 0),
            inQty: inSum,
            outQty: outSum,
            closingQty,
            txWithBalance
        };
    }

    function resolveInitialOpeningBeforeRangeFromHistory(invUpper, startDate, station, priorTxList) {
        const dayStartBoundary = `${startDate} 00:00:00`;
        let opening = 0;
        for (const t of (priorTxList || [])) {
            if (String(t.inv_code || '').trim().toUpperCase() !== invUpper) continue;
            if (t.record_status === '已作廢') continue;
            const ts = toTaipeiTimeStr(t.created_at);
            if (!ts || ts >= dayStartBoundary) continue;
            const io = classifyTxInOut(t, station);
            opening += io.delta;
        }
        return opening;
    }

    function extractKeyHandoverNodes(keyRows, station, rangeStartStr, rangeEndStr, handovers = []) {
        if (!['門診藥局', '住院藥局'].includes(station)) return [];
        const list = Array.isArray(keyRows) ? keyRows : [];
        const nodes = [];

        list.forEach(k => {
            if (!k) return;
            const rowStation = String(
                k.station || k.target_station || k.pharmacy_station || k.dept_name || ''
            ).trim();
            if (rowStation && rowStation !== station) return;

            const workDate = String(k.date || k.work_date || k.handover_date || '').trim();
            const matchedHandover = (handovers || []).find(h => {
                if (!h || String(h.check_status || '').trim() !== '已完成') return false;
                if (rowStation && String(h.station || '').trim() !== rowStation) return false;
                const hDate = toTaipeiTimeStr(h.locked_end || h.completed_at || h.created_at || '').substring(0, 10);
                return workDate && hDate === workDate;
            });

            const rawTime =
                k.custodian_time ||
                k.custodian_at ||
                k.custodian_datetime ||
                k.key_custody_at ||
                k.key_time ||
                k.key_at ||
                k.keeper_at ||
                k.keeper_time ||
                k.close_time ||
                (matchedHandover ? getRecordEffectiveTime(matchedHandover) : '') ||
                k.updated_at ||
                k.created_at ||
                '';

            const custodianTime = toTaipeiTimeStr(rawTime);
            const effTime = custodianTime || (workDate ? `${workDate} 23:59:59` : '');
            if (!effTime || effTime < rangeStartStr || effTime > rangeEndStr) return;

            const rawKeeperName =
                k.custodian_pharmacist ||
                k.custodian_name ||
                k.custodian ||
                k.custodian_user_name ||
                k.key_keeper_name ||
                k.key_keeper ||
                k.keeper_name ||
                k.keeper ||
                (matchedHandover ? (matchedHandover.receiver_name || matchedHandover.handover_name || '') : '') ||
                k.close_pharmacist ||
                k.operator_name ||
                k.user_name ||
                k.name ||
                '';

            const rawKeeperId =
                k.custodian_emp_id ||
                k.custodian_id ||
                k.key_keeper_id ||
                k.keeper_id ||
                k.operator_id ||
                k.user_id ||
                '';

            const custodianName = String(rawKeeperName || '').trim()
                || resolveUserNameById(rawKeeperId)
                || String(rawKeeperId || '').trim()
                || '-';

            const closeName = String(k.close_pharmacist || k.close_name || k.close_emp_id || '').trim();
            const label = closeName && closeName !== custodianName
                ? `交：${closeName} ➔ 保管：${custodianName}`
                : `保管：${custodianName}`;

            nodes.push({
                timeStr: effTime,
                label: `[鑰匙交接] ${effTime}｜${label}`,
                isKeyNode: true
            });
        });

        return nodes;
    }

    async function loadKeyHandoverNodesForStation(station, startDate, endDate, rangeStartStr, rangeEndStr, handovers = []) {
        if (!['門診藥局', '住院藥局'].includes(station)) return [];

        const cachedList = station === '門診藥局'
            ? (Array.isArray(window.keyHandoverOpdList) ? window.keyHandoverOpdList : [])
            : (Array.isArray(window.keyHandoverIpdList) ? window.keyHandoverIpdList : []);

        let rawKeyRows = cachedList;
        if (!rawKeyRows.length && typeof API?.get === 'function') {
            try {
                const fetched = await API.get('getKeyHandovers', { station, startDate, endDate });
                if (Array.isArray(fetched)) {
                    rawKeyRows = fetched;
                } else if (fetched && typeof fetched === 'object') {
                    rawKeyRows = [
                        ...(Array.isArray(fetched.opd) ? fetched.opd : []),
                        ...(Array.isArray(fetched.ipd) ? fetched.ipd : []),
                        ...(Array.isArray(fetched.rows) ? fetched.rows : [])
                    ];
                }
            } catch (_) {
                rawKeyRows = [];
            }
        }

        return extractKeyHandoverNodes(rawKeyRows, station, rangeStartStr, rangeEndStr, handovers);
    }

    async function validateAndCollectReportData(startDate, endDate, station) {
        const todayStr = getTaipeiTodayStr();
        const safeEnd = endDate > todayStr ? todayStr : endDate;
        const safeStart = startDate > safeEnd ? safeEnd : startDate;

        if (endDate > todayStr) {
            await Swal.fire('不可選擇未來日期', `結束日期不可晚於今日（${todayStr}），已自動調整為今日。`, 'warning');
        }

        const dates = enumerateDates(safeStart, safeEnd);
        if (!dates.length) {
            await Swal.fire('日期區間錯誤', '結束日期不可早於開始日期', 'warning');
            return null;
        }
        if (dates.length > 7) {
            await Swal.fire(
                '超過一週（7 天）上限',
                `目前選取 ${dates.length} 天，報表版面設計最多支援一週（7 天）同頁橫向呈現，請縮短日期區間或分批列印。`,
                'warning'
            );
            return null;
        }

        let handovers = Array.isArray(window.handoverList) ? window.handoverList : [];
        if (station && (!handovers.length || String(handovers[0]?.station || '').trim() !== station)) {
            handovers = await API.get('getHandovers', { station }).catch(() => handovers);
        }

        // 撈取截至結束日為止的所有管制藥正常歷程，以確保第一天 00:00:00 的期初結存準確
        const [allCtrlTxUpToEnd, realtimeBalRes] = await Promise.all([
            API.get('getTransactions', {
                endDate: dates[dates.length - 1],
                category: '全部',
                isCtrl: '1'
            }).catch(() => []),
            dates[dates.length - 1] === todayStr
                ? API.get('getCtrlRealtimeBalances', { station }).catch(() => null)
                : Promise.resolve(null)
        ]);

        const realtimeBalMap = (realtimeBalRes?.balances && typeof realtimeBalRes.balances === 'object')
            ? realtimeBalRes.balances
            : {};

        const validStationTx = (Array.isArray(allCtrlTxUpToEnd) ? allCtrlTxUpToEnd : [])
            .filter(t => {
                if (t.record_status === '已作廢') return false;
                const ts = toTaipeiTimeStr(t.created_at);
                if (!ts) return false;
                if (t.record_category === '調劑') return (t.station || '').trim() === station;
                if (t.record_category === '調撥') {
                    return (t.out_dept || '').trim() === station || (t.in_dept || '').trim() === station;
                }
                return false;
            })
            .sort((a, b) => {
                const tCmp = toTaipeiTimeStr(a.created_at).localeCompare(toTaipeiTimeStr(b.created_at));
                if (tCmp !== 0) return tCmp;
                return Number(a.id || 0) - Number(b.id || 0);
            });

        const rangeStartStr = `${dates[0]} 00:00:00`;
        const rangeEndStr = `${dates[dates.length - 1]} 23:59:59`;

        const validTx = validStationTx.filter(t => {
            const ts = toTaipeiTimeStr(t.created_at);
            return ts >= rangeStartStr && ts <= rangeEndStr;
        });

        const handoverNodes = (handovers || [])
            .filter(h => {
                if (!h || String(h.check_status || '').trim() !== '已完成') return false;
                if (station && String(h.station || '').trim() !== station) return false;
                const eff = getRecordEffectiveTime(h);
                return eff >= rangeStartStr && eff <= rangeEndStr;
            })
            .map(h => {
                const eff = getRecordEffectiveTime(h);
                const shift = String(h.shift_type || '').trim();
                const hoName = h.handover_name || h.handover_emp_id || '-';
                const rcName = h.receiver_name || h.receiver_emp_id || '-';
                return {
                    timeStr: eff,
                    label: `[${shift}] ${eff}｜交：${hoName} ➔ 接：${rcName}`,
                    isKeyNode: false
                };
            });

        const keyNodes = await loadKeyHandoverNodesForStation(
            station,
            dates[0],
            dates[dates.length - 1],
            rangeStartStr,
            rangeEndStr,
            handovers
        );

        const timelineNodes = [...handoverNodes, ...keyNodes]
            .sort((a, b) => a.timeStr.localeCompare(b.timeStr));

        const drugList = (window.ctrlDrugDB || []).filter(d => d.status === '可用' || d.status === '啟用');
        const effectiveDrugs = [...(drugList.length ? drugList : (window.ctrlDrugDB || []))].sort(compareDrugCode);

        const txBalanceById = new Map();
        const enrichedDetailTx = [];

        const drugSummaries = effectiveDrugs.map(d => {
            const inv = String(d.inv_code || '').trim();
            const invUpper = inv.toUpperCase();
            let carryBalance = resolveInitialOpeningBeforeRangeFromHistory(invUpper, dates[0], station, validStationTx);
            const reportOpeningBalance = carryBalance;

            const dayCols = dates.map(dayStr => {
                const dayTx = validTx.filter(t => toTaipeiTimeStr(t.created_at).substring(0, 10) === dayStr);
                const isTodayNotEnded = dayStr === todayStr;
                const matchedRtKey = isTodayNotEnded
                    ? Object.keys(realtimeBalMap).find(k => String(k || '').trim().toUpperCase() === invUpper)
                    : null;
                const rtOverride = matchedRtKey !== null && matchedRtKey !== undefined
                    ? Number(realtimeBalMap[matchedRtKey])
                    : null;

                const dayInfo = buildDaySummaryForStation(
                    invUpper,
                    dayStr,
                    station,
                    dayTx,
                    carryBalance,
                    rtOverride
                );
                carryBalance = dayInfo.closingQty;

                dayInfo.txWithBalance.forEach(item => {
                    if (item.id !== undefined && item.id !== null) {
                        txBalanceById.set(String(item.id), item.stationBalanceAfter);
                    }
                    enrichedDetailTx.push(item);
                });

                return {
                    date: dayStr,
                    inQty: dayInfo.inQty,
                    outQty: dayInfo.outQty,
                    closingQty: dayInfo.closingQty
                };
            });

            return {
                inv_code: inv,
                price_code: d.price_code || '',
                drug_name: d.drug_name || '',
                openingBalance: reportOpeningBalance,
                dayCols
            };
        });

        const knownInvSet = new Set(effectiveDrugs.map(d => String(d.inv_code || '').trim().toUpperCase()));
        const extraInvCodes = Array.from(new Set(
            validTx
                .map(t => String(t.inv_code || '').trim().toUpperCase())
                .filter(code => code && !knownInvSet.has(code))
        ));

        extraInvCodes.forEach(code => {
            let carry = resolveInitialOpeningBeforeRangeFromHistory(code, dates[0], station, validStationTx);
            dates.forEach(dayStr => {
                const dayTx = validTx.filter(t => toTaipeiTimeStr(t.created_at).substring(0, 10) === dayStr);
                const dayInfo = buildDaySummaryForStation(code, dayStr, station, dayTx, carry, null);
                carry = dayInfo.closingQty;
                dayInfo.txWithBalance.forEach(item => {
                    if (item.id !== undefined && item.id !== null) {
                        txBalanceById.set(String(item.id), item.stationBalanceAfter);
                    }
                    enrichedDetailTx.push(item);
                });
            });
        });

        const sortedDetailTx = (enrichedDetailTx.length ? enrichedDetailTx : validTx)
            .map(t => {
                const idKey = t.id !== undefined && t.id !== null ? String(t.id) : '';
                const computedBal = idKey && txBalanceById.has(idKey)
                    ? txBalanceById.get(idKey)
                    : (t.stationBalanceAfter ?? t.balances?.[station] ?? t.balance_after);
                return {
                    ...t,
                    stationBalanceAfter: computedBal
                };
            })
            .sort((a, b) => {
                const tCmp = toTaipeiTimeStr(a.created_at).localeCompare(toTaipeiTimeStr(b.created_at));
                if (tCmp !== 0) return tCmp;
                return Number(a.id || 0) - Number(b.id || 0);
            });

        return {
            station,
            dates,
            startDate: dates[0],
            endDate: dates[dates.length - 1],
            timelineNodes,
            drugSummaries,
            validTx: sortedDetailTx
        };
    }

    function buildReportHtmlDoc(report) {
        const esc = escapeHtmlText;
        const { station, dates, startDate, endDate, timelineNodes, drugSummaries, validTx } = report;
        const isMultiDay = dates.length > 1;
        const rangeTitle = isMultiDay ? `${startDate} ～ ${endDate}（共 ${dates.length} 天）` : `${startDate}（當日）`;
        const timelineHeading = isMultiDay ? '一、區間交接班藥師時間軸' : '一、今日交接班藥師時間軸';

        const timelineHtml = timelineNodes.length
            ? `<div class="timeline-row">${timelineNodes.map((node, i) => `
                <span class="tl-node">${esc(node.label)}</span>${i < timelineNodes.length - 1 ? '<span class="tl-arrow">➔</span>' : ''}
            `).join('')}</div>`
            : `<div class="tl-empty">此區間尚無已完成之交接班紀錄</div>`;

        const dayGroupHeaders = dates.map(d => `<th colspan="3" class="day-hdr">${esc(d.substring(5))}</th>`).join('');
        const daySubHeaders = dates.map(() => `<th>入庫</th><th>出庫</th><th class="bal-col">結存</th>`).join('');
        const dayColWidths = dates.map(() => `<col style="width:4.2%;"><col style="width:4.2%;"><col style="width:4.6%;">`).join('');

        const totalCols = 4 + dates.length * 3;
        const summaryBodyHtml = drugSummaries.length
            ? drugSummaries.map((row, idx) => {
                const zebraCls = idx % 2 === 1 ? 'zebra-row' : '';
                const cells = row.dayCols.map(c => `
                    <td class="right">${c.inQty}</td>
                    <td class="right">${c.outQty}</td>
                    <td class="right bold bal-col">${c.closingQty}</td>
                `).join('');
                return `
                    <tr class="${zebraCls}">
                        <td>${idx + 1}</td>
                        <td class="mono">${esc(row.inv_code)}</td>
                        <td class="left bold">${esc(row.drug_name)}</td>
                        <td class="right bold bal-col">${row.openingBalance}</td>
                        ${cells}
                    </tr>
                `;
            }).join('')
            : `<tr><td colspan="${totalCols}" style="text-align:center;">無管制藥品資料</td></tr>`;

        const renderDetailTableRows = (list) => {
            if (!list.length) {
                return '<tr><td colspan="12" style="text-align:center;padding:8px;color:#444;">無正常調劑／異動紀錄</td></tr>';
            }
            return list.map((t, i) => {
                const zebraCls = i % 2 === 1 ? 'zebra-row' : '';
                const tpTime = toTaipeiTimeStr(t.created_at);
                const io = classifyTxInOut(t, station);
                const orderNo = io.isReturn
                    ? (t.return_no || t.prescribe_no || '-')
                    : (t.prescribe_no || t.return_no || '-');
                const rawBal = t.stationBalanceAfter ?? t.balances?.[station] ?? t.balance_after;
                const balVal = (rawBal !== null && rawBal !== undefined && rawBal !== '')
                    ? String(rawBal)
                    : '-';
                const workLabel = t.record_category === '調撥'
                    ? `${t.action_type || '調撥'} (${t.out_dept || '-'}➔${t.in_dept || '-'})`
                    : (t.action_type || (io.isReturn ? '退藥' : '調劑'));
                const noteText = t.remark || t.review_reason || t.sap_reason || '-';

                return `
                    <tr class="${zebraCls}">
                        <td>${i + 1}</td>
                        <td class="mono">${esc(tpTime)}</td>
                        <td>${esc(workLabel)}</td>
                        <td>${esc(t.operator_name || '-')}</td>
                        <td class="mono">${esc(t.inv_code || '')}</td>
                        <td class="left">${esc(t.drug_name || '')}</td>
                        <td class="mono">${esc(orderNo)}</td>
                        <td class="mono">${esc(t.patient_no || '-')}</td>
                        <td class="right">${io.inQty > 0 ? io.inQty : '-'}</td>
                        <td class="right">${io.outQty > 0 ? io.outQty : '-'}</td>
                        <td class="right bold bal-col">${esc(balVal)}</td>
                        <td class="left small-tx">${esc(noteText)}</td>
                    </tr>
                `;
            }).join('');
        };

        const detailThead = `
            <thead>
                <tr>
                    <th style="width:3.5%;">序</th>
                    <th style="width:11%;">時間</th>
                    <th style="width:11%;">工作項目</th>
                    <th style="width:7%;">藥師</th>
                    <th style="width:8%;">藥品代碼</th>
                    <th style="width:19.5%;">藥品名稱</th>
                    <th style="width:7.5%;">領/退藥號</th>
                    <th style="width:7.5%;">病歷號</th>
                    <th style="width:4.5%;">入庫</th>
                    <th style="width:4.5%;">出庫</th>
                    <th style="width:5.5%;" class="bal-col">結存</th>
                    <th style="width:8.5%;">備註</th>
                </tr>
            </thead>
        `;

        const thirdSectionBodyHtml = isMultiDay
            ? dates.map(d => {
                const dayRows = validTx.filter(t => toTaipeiTimeStr(t.created_at).substring(0, 10) === d);
                return `
                    <div class="day-seg-title">${esc(d)}（共 ${dayRows.length} 筆）</div>
                    <table>
                        ${detailThead}
                        <tbody>${renderDetailTableRows(dayRows)}</tbody>
                    </table>
                `;
            }).join('')
            : `
                <table>
                    ${detailThead}
                    <tbody>${renderDetailTableRows(validTx)}</tbody>
                </table>
            `;

        return `<!DOCTYPE html>
<html lang="zh-TW">
<head>
<meta charset="UTF-8">
<title>${esc(station)} 管制藥品報表 - ${esc(startDate)}～${esc(endDate)}</title>
<style>
  @page { size: A4 landscape; margin: 7mm 8mm; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  * { box-sizing: border-box; }
  body { font-family: "Microsoft JhengHei", "PingFang TC", sans-serif; color: #111; margin: 0; padding: 0; font-size: 8.5pt; }
  .header { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #222; padding-bottom: 4px; margin-bottom: 6px; gap: 10px; }
  .title { font-size: 13pt; font-weight: 700; margin: 0 0 2px 0; }
  .meta { font-size: 8pt; color: #222; }
  .sign-box { border: 1px solid #222; padding: 3px 10px; min-width: 120px; height: 42px; display: flex; flex-direction: column; justify-content: space-between; font-size: 8pt; }
  .sign-title { font-weight: 700; text-align: center; border-bottom: 1px solid #999; padding-bottom: 1px; }
  .sec-title { font-size: 9.5pt; font-weight: 700; margin: 6px 0 3px 0; padding-left: 5px; border-left: 3px solid #222; }
  .timeline-row { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; background: #f8f9fa; border: 1px solid #d1d5db; padding: 4px 6px; border-radius: 3px; font-size: 7.6pt; color: #111; }
  .tl-node { white-space: nowrap; }
  .tl-arrow { font-weight: 700; color: #333; }
  .tl-empty { font-size: 7.8pt; color: #444; padding: 3px 0; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; word-break: break-word; border-top: 1px solid #333; border-bottom: 1px solid #333; }
  th, td { border: none; border-bottom: 1px solid #d1d5db; padding: 2.5px 4px; font-size: 7.3pt; line-height: 1.25; vertical-align: middle; color: #111; }
  th { background: #f3f4f6; font-weight: 700; text-align: center; border-bottom: 1px solid #444; }
  .day-hdr { background: #e5e7eb; }
  .bal-col { background: #e5e7eb; }
  tr.zebra-row td { background: #f8f9fa; }
  tr.zebra-row td.bal-col { background: #d1d5db; }
  thead { display: table-header-group; }
  tr { page-break-inside: avoid; break-inside: avoid; }
  .mono { font-family: Consolas, monospace; text-align: center; }
  .left { text-align: left; }
  .right { text-align: right; }
  .bold { font-weight: 700; }
  .small-tx { font-size: 7pt; color: #222; }
  .page-break { page-break-before: always; break-before: page; }
  .day-seg-title { font-size: 8.8pt; font-weight: 700; margin: 8px 0 3px 0; background: #f3f4f6; padding: 3px 6px; border-left: 3px solid #333; color: #111; }
  @media print { .no-print { display: none !important; } }
</style>
</head>
<body>
  <div class="no-print" style="margin-bottom:6px;text-align:right;">
    <button onclick="window.print()" style="padding:5px 12px;font-size:9.5pt;cursor:pointer;">列印 / 另存 PDF</button>
  </div>

  <div class="header">
    <div>
      <h1 class="title">亞東紀念醫院 藥學部｜${esc(station)} 管制藥品結存與調劑報表</h1>
      <div class="meta">統計區間：<strong>${esc(rangeTitle)}</strong>（上限 7 天）</div>
    </div>
    <div class="sign-box">
      <div class="sign-title">接班藥師蓋章</div>
      <div></div>
    </div>
  </div>

  <div class="sec-title">${esc(timelineHeading)}</div>
  ${timelineHtml}

  <div class="sec-title">二、管制藥品結存彙總（前班結存基準日：${esc(startDate)} 00:00:00）</div>
  <table>
    <colgroup>
      <col style="width:3.5%;">
      <col style="width:7.5%;">
      <col style="width:18%;">
      <col style="width:6%;">
      ${dayColWidths}
    </colgroup>
    <thead>
      <tr>
        <th rowspan="2">序</th>
        <th rowspan="2">藥品代碼</th>
        <th rowspan="2">管制藥品名稱</th>
        <th rowspan="2" class="bal-col">${esc(startDate.substring(5))}<br>前班結存</th>
        ${dayGroupHeaders}
      </tr>
      <tr>
        ${daySubHeaders}
      </tr>
    </thead>
    <tbody>
      ${summaryBodyHtml}
    </tbody>
  </table>

  <div class="page-break">
    <div class="sec-title">三、管制藥品調劑紀錄單（不含已作廢紀錄，依時間排序）</div>
    ${thirdSectionBodyHtml}
  </div>

  <script>
    window.addEventListener('load', () => {
      setTimeout(() => { window.print(); }, 200);
    });
  </script>
</body>
</html>`;
    }

    function renderPreviewCard(report) {
        const box = document.getElementById('ctrlPrintPreviewContainer');
        if (!box) return;
        const { dates, timelineNodes, drugSummaries, validTx } = report;
        const isMultiDay = dates.length > 1;

        const tlHtml = timelineNodes.length
            ? timelineNodes.map((node, idx) => `
                <span class="badge ${idx % 2 === 1 ? 'bg-light text-dark border' : 'bg-secondary bg-opacity-10 text-dark border'} me-1 mb-1">${escapeHtmlText(node.label)}</span>
            `).join('')
            : '<span class="text-muted">此區間無已完成交接班紀錄</span>';

        const dayHeadersHtml = dates.map(d => `<th>${escapeHtmlText(d.substring(5))} 入</th><th>出</th><th class="table-secondary">存</th>`).join('');
        const sampleRowsHtml = drugSummaries.slice(0, 8).map((r, i) => {
            const rowCls = i % 2 === 1 ? 'table-light' : '';
            return `
                <tr class="${rowCls}">
                    <td>${i + 1}</td>
                    <td class="font-monospace">${escapeHtmlText(r.inv_code)}</td>
                    <td class="text-start">${escapeHtmlText(r.drug_name)}</td>
                    <td class="text-end fw-bold table-secondary">${r.openingBalance}</td>
                    ${r.dayCols.map(c => `<td class="text-end">${c.inQty}</td><td class="text-end">${c.outQty}</td><td class="text-end fw-bold table-secondary">${c.closingQty}</td>`).join('')}
                </tr>
            `;
        }).join('');

        box.className = 'border rounded p-3 bg-white';
        box.innerHTML = `
            <div class="mb-2"><strong>一、交接班藥師時間軸：</strong><div class="mt-1">${tlHtml}</div></div>
            <div class="mb-2"><strong>二、管制藥品結存彙總（共 ${drugSummaries.length} 項，預覽前 8 項）：</strong></div>
            <div class="table-responsive mb-3">
                <table class="table table-sm text-center align-middle small mb-0 border-top border-bottom">
                    <thead class="table-light">
                        <tr>
                            <th>#</th>
                            <th>代碼</th>
                            <th class="text-start">藥品名稱</th>
                            <th class="table-secondary">前班結存</th>
                            ${dayHeadersHtml}
                        </tr>
                    </thead>
                    <tbody>${sampleRowsHtml || '<tr><td colspan="7" class="text-muted">無資料</td></tr>'}</tbody>
                </table>
            </div>
            <div class="small text-dark">
                <strong>三、管制藥品調劑紀錄單：</strong>共 <strong>${validTx.length}</strong> 筆正常紀錄${isMultiDay ? '（列印時將依天分段）' : '（單日明細）'}。
            </div>
        `;
    }

    function syncDayCountBadge() {
        enforceDateInputMaxToday();
        const sVal = document.getElementById('ctrlPrintStartDate')?.value || '';
        const eVal = document.getElementById('ctrlPrintEndDate')?.value || '';
        const badge = document.getElementById('ctrlPrintDaysBadge');
        if (!badge) return;
        const dates = enumerateDates(sVal, eVal);
        if (!dates.length) {
            badge.textContent = '區間待確認';
            badge.className = 'badge bg-secondary text-white';
            return;
        }
        badge.textContent = `${dates.length} 天${dates.length > 7 ? '（超過一週上限）' : ''}`;
        badge.className = dates.length > 7 ? 'badge bg-dark text-white' : 'badge bg-light text-dark border';
    }

    async function refreshPrintPreview() {
        enforceDateInputMaxToday();
        const station = getCurrentStationName();
        const stLabel = document.getElementById('ctrlPrintStationLabel');
        if (stLabel) stLabel.textContent = `單位：${station || '-'}`;

        const sVal = document.getElementById('ctrlPrintStartDate')?.value || getTaipeiTodayStr();
        const eVal = document.getElementById('ctrlPrintEndDate')?.value || sVal;
        syncDayCountBadge();

        const report = await validateAndCollectReportData(sVal, eVal, station);
        if (report) renderPreviewCard(report);
    }

    window.openCtrlPrintReportByDate = async function (targetDate) {
        const today = getTaipeiTodayStr();
        const rawDate = String(targetDate || '').trim() || today;
        const cleanDate = rawDate > today ? today : rawDate;
        pendingReportDateRange = { startDate: cleanDate, endDate: cleanDate };
        await window.switchTab?.('ctrl-print-report');
    };

    window.initCtrlPrintReportView = async function () {
        enforceDateInputMaxToday();
        const today = getTaipeiTodayStr();
        const sEl = document.getElementById('ctrlPrintStartDate');
        const eEl = document.getElementById('ctrlPrintEndDate');

        if (pendingReportDateRange) {
            if (sEl) sEl.value = pendingReportDateRange.startDate > today ? today : pendingReportDateRange.startDate;
            if (eEl) eEl.value = pendingReportDateRange.endDate > today ? today : pendingReportDateRange.endDate;
            pendingReportDateRange = null;
        } else {
            if (sEl && (!sEl.value || sEl.value > today)) sEl.value = today;
            if (eEl && (!eEl.value || eEl.value > today)) eEl.value = today;
        }

        await refreshPrintPreview();
    };

    window.printCloseHandoverPdfReport = async function (handoverId) {
        const rec = (window.handoverList || []).find(r => String(r.id) === String(handoverId));
        const dateStr = rec
            ? (toTaipeiTimeStr(rec.locked_end || rec.period_start || rec.created_at) || getTaipeiTodayStr()).substring(0, 10)
            : getTaipeiTodayStr();
        await window.openCtrlPrintReportByDate(dateStr);
    };

    document.addEventListener('DOMContentLoaded', () => {
        enforceDateInputMaxToday();

        ['ctrlPrintStartDate', 'ctrlPrintEndDate'].forEach(id => {
            document.getElementById(id)?.addEventListener('change', async () => {
                enforceDateInputMaxToday();
                syncDayCountBadge();
                await refreshPrintPreview();
            });
        });

        document.getElementById('ctrlPrintTodayBtn')?.addEventListener('click', async () => {
            const today = getTaipeiTodayStr();
            const sEl = document.getElementById('ctrlPrintStartDate');
            const eEl = document.getElementById('ctrlPrintEndDate');
            if (sEl) sEl.value = today;
            if (eEl) eEl.value = today;
            await refreshPrintPreview();
        });

        document.getElementById('ctrlPrintWeekBtn')?.addEventListener('click', async () => {
            const today = getTaipeiTodayStr();
            const todayMs = parseDateToUtcMs(today);
            const startStr = formatUtcMsToDateStr(todayMs - 6 * 86400 * 1000);
            const sEl = document.getElementById('ctrlPrintStartDate');
            const eEl = document.getElementById('ctrlPrintEndDate');
            if (sEl) sEl.value = startStr;
            if (eEl) eEl.value = today;
            await refreshPrintPreview();
        });

        document.getElementById('ctrlPrintPreviewBtn')?.addEventListener('click', refreshPrintPreview);

        document.getElementById('ctrlPrintOpenPdfBtn')?.addEventListener('click', async () => {
            enforceDateInputMaxToday();
            const station = getCurrentStationName();
            const sVal = document.getElementById('ctrlPrintStartDate')?.value || getTaipeiTodayStr();
            const eVal = document.getElementById('ctrlPrintEndDate')?.value || sVal;
            const report = await validateAndCollectReportData(sVal, eVal, station);
            if (!report) return;

            const htmlDoc = buildReportHtmlDoc(report);
            const win = window.open('', '_blank');
            if (!win) {
                await Swal.fire('無法開啟視窗', '請允許瀏覽器開啟彈出視窗以產生報表', 'warning');
                return;
            }
            win.document.open();
            win.document.write(htmlDoc);
            win.document.close();
        });
    });

    window.exportTransferSummaryCsv = function (rows) {
        const list = Array.isArray(rows) ? rows : [];
        if (!list.length) {
            Swal.fire('無資料', '目前沒有可匯出的明細', 'info');
            return;
        }
        const todayStr = getTaipeiTodayStr();
        const headers = [
            '時間（台灣）', '撥出單位', '撥入單位', '領藥號/退藥號', '病歷號', '處方日期',
            '藥品代碼', '藥品名稱', '數量', '藥師',
            '覆核狀態', '覆核 Note', '覆核人', '覆核時間',
            'SAP 狀態', 'SAP Note', 'SAP 操作人', 'SAP 時間',
            '紀錄狀態'
        ];
        const csvRows = list.map(r => {
            const voided = r.record_status === '已作廢';
            const isReturn = String(r.action_type || '').includes('退藥') || Number(r.quantity) > 0;
            const orderNo = String((isReturn ? (r.return_no || r.prescribe_no) : (r.prescribe_no || r.return_no)) || '').trim() || '-';
            const pDate = String(r.prescribe_date || '').trim();
            const nonToday = (!pDate || pDate === todayStr) ? '-' : pDate;
            return [
                toTaipeiTimeStr(r.created_at),
                r.out_dept || '',
                r.in_dept || '',
                orderNo,
                String(r.patient_no || '').trim() || '-',
                nonToday,
                r.inv_code || '',
                r.drug_name || '',
                r.quantity ?? '',
                r.operator_name || '',
                getReviewStatusText(r),
                voided ? '' : (r.review_reason || ''),
                voided ? '' : (r.reviewed_by_name || r.reviewed_by_id || ''),
                voided ? '' : toTaipeiTimeStr(r.reviewed_at || ''),
                getSapStatusText(r),
                voided ? '' : (r.sap_reason || ''),
                voided ? '' : (r.sap_updated_by_name || r.sap_updated_by_id || ''),
                voided ? '' : toTaipeiTimeStr(r.sap_updated_at || ''),
                r.record_status || '正常'
            ];
        });
        triggerCsvDownload(`調撥明細_${todayStr}.csv`, headers, csvRows);
    };

    window.exportSapSummaryCsv = function (rows) {
        const list = Array.isArray(rows) ? rows : [];
        if (!list.length) {
            Swal.fire('無資料', '目前沒有可匯出的紀錄', 'info');
            return;
        }
        const todayStr = getTaipeiTodayStr();
        const headers = [
            '時間（台灣）', '撥出單位', '撥入單位', '藥品代碼', '批價代碼', '藥品名稱', '數量', '藥師',
            '覆核狀態', '覆核 Note', '覆核人', '覆核時間',
            'SAP 狀態', 'SAP Note', 'SAP 操作人', 'SAP 時間',
            '調撥備註', '紀錄狀態'
        ];
        const csvRows = list.map(r => {
            const voided = r.record_status === '已作廢';
            return [
                toTaipeiTimeStr(r.created_at),
                r.out_dept || '',
                r.in_dept || '',
                r.inv_code || '',
                r.price_code || '',
                r.drug_name || '',
                r.quantity ?? '',
                r.operator_name || '',
                getReviewStatusText(r),
                voided ? '' : (r.review_reason || ''),
                voided ? '' : (r.reviewed_by_name || r.reviewed_by_id || ''),
                voided ? '' : toTaipeiTimeStr(r.reviewed_at || ''),
                getSapStatusText(r),
                voided ? '' : (r.sap_reason || ''),
                voided ? '' : (r.sap_updated_by_name || r.sap_updated_by_id || ''),
                voided ? '' : toTaipeiTimeStr(r.sap_updated_at || ''),
                r.remark || '',
                r.record_status || '正常'
            ];
        });
        triggerCsvDownload(`藥庫SAP登帳匯總_${todayStr}.csv`, headers, csvRows);
    };

    window.exportCtrlHistoryCsv = function (rows) {
        const list = Array.isArray(rows) ? rows : [];
        if (!list.length) {
            Swal.fire('無資料可匯出', '目前篩選條件下沒有紀錄', 'info');
            return;
        }
        const todayStr = getTaipeiTodayStr();
        const station = getCurrentStationName();
        const headers = [
            '時間（台灣）', '分類', '項目', '處方日期', '領藥號/退藥號', '病歷號',
            '藥品代碼', '藥品名稱', '數量', '結存量', '藥師', '紀錄狀態',
            '覆核狀態', '覆核 Note', '覆核人', '覆核時間',
            'SAP 狀態', 'SAP Note', 'SAP 操作人', 'SAP 時間'
        ];
        const csvRows = list.map(r => {
            const voided = r.record_status === '已作廢';
            const cat = String(r.record_category || '').trim() === '調撥' || String(r.action_type || '').includes('調撥')
                ? '調撥管制藥'
                : ((String(r.action_type || '').includes('退藥') || Number(r.quantity) > 0) ? '退藥' : '調劑');
            const isReturn = cat === '退藥';
            const orderNo = String((isReturn ? (r.return_no || r.prescribe_no) : (r.prescribe_no || r.return_no)) || '').trim() || '-';
            const pDate = String(r.prescribe_date || '').trim();
            const nonToday = (!pDate || pDate === todayStr) ? '-' : pDate;
            const stBal = r.stationBalanceAfter ?? (station && r.balances ? r.balances[station] : undefined) ?? r.balance_after;
            const balCsv = voided ? '-' : (stBal ?? '-');
            return [
                toTaipeiTimeStr(r.created_at),
                cat,
                r.action_type || '',
                nonToday,
                orderNo,
                String(r.patient_no || '').trim() || '-',
                r.inv_code || '',
                r.drug_name || '',
                r.quantity ?? '',
                balCsv,
                r.operator_name || '',
                r.record_status || '正常',
                getReviewStatusText(r),
                voided ? '' : (r.review_reason || ''),
                voided ? '' : (r.reviewed_by_name || r.reviewed_by_id || ''),
                voided ? '' : toTaipeiTimeStr(r.reviewed_at || ''),
                getSapStatusText(r),
                voided ? '' : (r.sap_reason || ''),
                voided ? '' : (r.sap_updated_by_name || r.sap_updated_by_id || ''),
                voided ? '' : toTaipeiTimeStr(r.sap_updated_at || '')
            ];
        });
        triggerCsvDownload(`覆核管制藥_${station || '全部'}_${todayStr}.csv`, headers, csvRows);
    };

    window.exportCtrlQueryCsv = function (rows, resolveShiftSegmentFn) {
        const list = Array.isArray(rows) ? rows : [];
        if (!list.length) {
            Swal.fire('無資料', '目前沒有可匯出的紀錄', 'info');
            return;
        }
        const todayStr = getTaipeiTodayStr();
        const station = getCurrentStationName();
        const headers = [
            '班別分段', '時間（台灣）', '單位', '撥出', '撥入', '作業類別', '工作項目',
            '處方日期', '領藥號/退藥號', '病歷號', '藥品代碼', '藥品名稱', '數量', '結存量',
            '藥師', '紀錄狀態', '覆核狀態', '覆核 Note', '覆核人', '覆核時間'
        ];
        const csvRows = list.map(r => {
            const voided = r.record_status === '已作廢';
            const cat = String(r.record_category || '').trim() === '調撥' || String(r.action_type || '').includes('調撥')
                ? '調撥管制藥'
                : ((String(r.action_type || '').includes('退藥') || Number(r.quantity) > 0) ? '退藥' : '調劑');
            const isReturn = cat === '退藥';
            const orderNo = String((isReturn ? (r.return_no || r.prescribe_no) : (r.prescribe_no || r.return_no)) || '').trim() || '-';
            const pDate = String(r.prescribe_date || '').trim();
            const nonToday = (!pDate || pDate === todayStr) ? '-' : pDate;
            const stBal = r.stationBalanceAfter ?? (station && r.balances ? r.balances[station] : undefined) ?? r.balance_after;
            const balCsv = voided ? '-' : (stBal ?? '-');
            const seg = typeof resolveShiftSegmentFn === 'function' ? resolveShiftSegmentFn(r) : '其他／未分班';
            return [
                seg,
                toTaipeiTimeStr(r.created_at),
                r.station || '',
                r.out_dept || '',
                r.in_dept || '',
                cat,
                r.action_type || '',
                nonToday,
                orderNo,
                String(r.patient_no || '').trim() || '-',
                r.inv_code || '',
                r.drug_name || '',
                r.quantity ?? '',
                balCsv,
                r.operator_name || '',
                r.record_status || '正常',
                getReviewStatusText(r),
                voided ? '' : (r.review_reason || ''),
                voided ? '' : (r.reviewed_by_name || r.reviewed_by_id || ''),
                voided ? '' : toTaipeiTimeStr(r.reviewed_at || '')
            ];
        });
        triggerCsvDownload(`管制藥紀錄查詢_${todayStr}.csv`, headers, csvRows);
    };

    window.exportCsv = triggerCsvDownload;
})();
