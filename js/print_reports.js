// js/print_reports.js
(function () {
    function getTaipeiTodayStr() {
        if (typeof getTodayDateStr === 'function') return getTodayDateStr();
        if (typeof getTaipeiDateStr === 'function') return getTaipeiDateStr(0);
        return new Date(Date.now() + 8 * 3600 * 1000).toISOString().split('T')[0];
    }

    function toTaipeiTimeStr(raw) {
        if (!raw) return '';
        if (typeof toTaipeiStr === 'function') return toTaipeiStr(raw);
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

    function getRecordEffectiveTime(rec) {
        if (!rec) return '';
        return toTaipeiTimeStr(rec.locked_end || rec.completed_at || rec.created_at || '');
    }

    function resolveOpeningBalanceAtMidnight(invUpper, targetDate, recSnapMap, allHandovers) {
        const dayStartBoundary = `${targetDate} 00:00:00`;

        const priorCompleted = (allHandovers || [])
            .filter(h => {
                if (!h || String(h.check_status || '').trim() !== '已完成') return false;
                const eff = toTaipeiTimeStr(h.locked_end || h.completed_at || h.created_at || '');
                return eff && eff < dayStartBoundary;
            })
            .sort((a, b) => getRecordEffectiveTime(b).localeCompare(getRecordEffectiveTime(a)));

        if (priorCompleted.length > 0 && Array.isArray(priorCompleted[0].snapshot)) {
            const found = priorCompleted[0].snapshot.find(
                s => String(s.inv_code || '').trim().toUpperCase() === invUpper
            );
            if (found) {
                return Number(found.actual_qty ?? found.theoretical_qty ?? found.prev_balance ?? 0);
            }
        }

        const recSnap = recSnapMap.get(invUpper);
        if (recSnap && recSnap.prev_balance !== undefined && recSnap.prev_balance !== null && recSnap.prev_balance !== '') {
            return Number(recSnap.prev_balance);
        }
        return 0;
    }

    window.printCloseHandoverPdfReport = async function (handoverId) {
        const rec = (window.handoverList || []).find(r => String(r.id) === String(handoverId));
        if (!rec) {
            await Swal.fire('找不到紀錄', '查無此筆關門班交接紀錄', 'warning');
            return;
        }

        const station = String(rec.station || getCurrentStationName() || '').trim();
        const refTimeStr = toTaipeiTimeStr(rec.locked_end || rec.period_start || rec.created_at)
            || `${getTaipeiTodayStr()} 23:59:59`;
        const targetDate = refTimeStr.substring(0, 10);
        const dayStartStr = `${targetDate} 00:00:00`;
        const dayEndStr = `${targetDate} 23:59:59`;

        let txRows = [];
        try {
            const res = await API.get('getTransactions', {
                startDate: targetDate,
                endDate: targetDate,
                category: '全部',
                isCtrl: '1'
            });
            txRows = (Array.isArray(res) ? res : [])
                .filter(t => {
                    if (t.record_status === '已作廢') return false;
                    const ts = toTaipeiTimeStr(t.created_at);
                    if (!ts || ts < dayStartStr || ts > dayEndStr) return false;
                    if (t.record_category === '調劑') return (t.station || '').trim() === station;
                    if (t.record_category === '調撥') {
                        return (t.out_dept || '').trim() === station || (t.in_dept || '').trim() === station;
                    }
                    return false;
                })
                .sort((a, b) => toTaipeiTimeStr(a.created_at).localeCompare(toTaipeiTimeStr(b.created_at)));
        } catch (_) {
            txRows = [];
        }

        const recSnapMap = new Map();
        if (Array.isArray(rec.snapshot)) {
            rec.snapshot.forEach(s => {
                recSnapMap.set(String(s.inv_code || '').trim().toUpperCase(), s);
            });
        }

        const drugList = (window.ctrlDrugDB || []).length
            ? window.ctrlDrugDB
            : Array.from(recSnapMap.values());

        const esc = escapeHtmlText;

        const summaryRowsHtml = drugList.map((d, idx) => {
            const inv = String(d.inv_code || '').trim();
            const invUpper = inv.toUpperCase();
            const s = recSnapMap.get(invUpper) || {};

            const prevQty = resolveOpeningBalanceAtMidnight(invUpper, targetDate, recSnapMap, window.handoverList || []);
            const drugTx = txRows.filter(t => String(t.inv_code || '').trim().toUpperCase() === invUpper);

            let transferOutQty = 0;
            let transferInQty = 0;
            let dispenseOutQty = 0;
            let returnInQty = 0;

            drugTx.forEach(t => {
                const absQ = Math.abs(Number(t.quantity || 0));
                const cat = String(t.record_category || '').trim();
                if (cat === '調撥') {
                    const outD = String(t.out_dept || '').trim();
                    const inD = String(t.in_dept || '').trim();
                    if (outD === station && inD !== station) {
                        transferOutQty += absQ;
                    } else if (inD === station && outD !== station) {
                        transferInQty += absQ;
                    }
                } else if (cat === '調劑') {
                    const rawQ = Number(t.quantity || 0);
                    const isReturn = String(t.action_type || '').includes('退藥') || rawQ > 0;
                    if (isReturn) {
                        returnInQty += absQ;
                    } else {
                        dispenseOutQty += absQ;
                    }
                }
            });

            const closingQty = prevQty + transferInQty + returnInQty - transferOutQty - dispenseOutQty;
            const hasActual = s.actual_qty !== undefined && s.actual_qty !== null && s.actual_qty !== '';
            const actualQty = hasActual ? Number(s.actual_qty) : closingQty;

            return `
                <tr>
                    <td>${idx + 1}</td>
                    <td class="mono">${esc(inv)}</td>
                    <td class="mono">${esc(d.price_code || s.price_code || '-')}</td>
                    <td class="left bold">${esc(d.drug_name || s.drug_name || '')}</td>
                    <td class="right">${prevQty}</td>
                    <td class="right ${transferOutQty > 0 ? 'out-val' : ''}">${transferOutQty}</td>
                    <td class="right ${transferInQty > 0 ? 'in-val' : ''}">${transferInQty}</td>
                    <td class="right ${dispenseOutQty > 0 ? 'out-val' : ''}">${dispenseOutQty}</td>
                    <td class="right ${returnInQty > 0 ? 'in-val' : ''}">${returnInQty}</td>
                    <td class="right bold">${closingQty}</td>
                    <td class="right bold">${actualQty}</td>
                </tr>
            `;
        }).join('');

        const detailRowsHtml = txRows.length
            ? txRows.map((t, idx) => {
                const tpTime = toTaipeiTimeStr(t.created_at);
                const cat = String(t.record_category || '').trim();
                const rawQ = Number(t.quantity || 0);
                const absQ = Math.abs(rawQ);
                const isReturn = cat === '調劑' && (String(t.action_type || '').includes('退藥') || rawQ > 0);
                const isTransferOut = cat === '調撥' && String(t.out_dept || '').trim() === station;
                const isTransferIn = cat === '調撥' && String(t.in_dept || '').trim() === station;

                let outDisp = '';
                let inDisp = '';
                if (cat === '調劑') {
                    if (isReturn) inDisp = absQ;
                    else outDisp = absQ;
                } else if (cat === '調撥') {
                    if (isTransferOut) outDisp = absQ;
                    if (isTransferIn) inDisp = absQ;
                }

                const workLabel = cat === '調撥'
                    ? (t.action_type || '調撥')
                    : (t.action_type || (isReturn ? '退藥' : '調劑'));

                const dispenseNo = isReturn ? '' : (t.prescribe_no || '');
                const returnNo = isReturn ? (t.return_no || t.prescribe_no || '') : (t.return_no || '');
                const balVal = (t.balance_after !== null && t.balance_after !== undefined && t.balance_after !== '')
                    ? String(t.balance_after)
                    : '-';
                const revStatus = (t.sap_status || '').trim() || '待處理';
                const noteVal = (t.sap_reason || t.remark || '').trim() || '-';

                return `
                    <tr>
                        <td>${idx + 1}</td>
                        <td class="mono">${esc(tpTime)}</td>
                        <td>${esc(workLabel)}</td>
                        <td>${esc(t.operator_name || '-')}</td>
                        <td class="mono">${esc(t.inv_code || '')}</td>
                        <td class="left">${esc(t.drug_name || '')}</td>
                        <td class="mono">${esc(dispenseNo || '-')}</td>
                        <td class="mono">${esc(returnNo || '-')}</td>
                        <td class="mono">${esc(t.patient_no || '-')}</td>
                        <td>${esc(t.out_dept || '-')}</td>
                        <td>${esc(t.in_dept || '-')}</td>
                        <td class="right ${outDisp !== '' ? 'out-val' : ''}">${outDisp !== '' ? outDisp : '-'}</td>
                        <td class="right ${inDisp !== '' ? 'in-val' : ''}">${inDisp !== '' ? inDisp : '-'}</td>
                        <td class="right bold">${esc(balVal)}</td>
                        <td>${esc(revStatus)}</td>
                        <td class="left small-tx">${esc(noteVal)}</td>
                    </tr>
                `;
            }).join('')
            : '<tr><td colspan="16" style="text-align:center;padding:12px;color:#555;">當日無正常調劑／退藥／調撥異動明細</td></tr>';

        const htmlDoc = `<!DOCTYPE html>
<html lang="zh-TW">
<head>
<meta charset="UTF-8">
<title>${esc(station)} 管制藥品結存報表 - ${esc(targetDate)}</title>
<style>
  @page { size: A4 landscape; margin: 9mm; }
  * { box-sizing: border-box; }
  body { font-family: "Microsoft JhengHei", "PingFang TC", sans-serif; color: #111; margin: 0; padding: 0; font-size: 9.5pt; }
  .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #222; padding-bottom: 6px; margin-bottom: 10px; gap: 12px; }
  .title { font-size: 14.5pt; font-weight: 700; margin: 0 0 4px 0; }
  .meta { font-size: 8.8pt; color: #222; line-height: 1.5; }
  .sign-box { border: 1.5px solid #222; padding: 4px 12px; min-width: 128px; height: 54px; display: flex; flex-direction: column; justify-content: space-between; font-size: 8.5pt; }
  .sign-title { font-weight: 700; text-align: center; border-bottom: 1px dashed #888; padding-bottom: 2px; }
  .section-title { font-size: 10.5pt; font-weight: 700; margin: 8px 0 5px 0; padding-left: 6px; border-left: 4px solid #333; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; word-break: break-word; }
  th, td { border: 1px solid #444; padding: 3px 4px; font-size: 8pt; line-height: 1.25; vertical-align: middle; }
  th { background: #f2f2f2; font-weight: 700; text-align: center; }
  thead { display: table-header-group; }
  tr { page-break-inside: avoid; break-inside: avoid; }
  .mono { font-family: Consolas, monospace; text-align: center; }
  .left { text-align: left; }
  .right { text-align: right; }
  .bold { font-weight: 700; }
  .out-val { color: #b91c1c; font-weight: 700; }
  .in-val { color: #15803d; font-weight: 700; }
  .small-tx { font-size: 7.5pt; color: #222; }
  .page-break { page-break-before: always; break-before: page; margin-top: 12px; }
  @media print {
    .no-print { display: none !important; }
  }
</style>
</head>
<body>
  <div class="no-print" style="margin-bottom:8px;text-align:right;">
    <button onclick="window.print()" style="padding:6px 14px;font-size:10pt;cursor:pointer;">列印 / 另存 PDF</button>
  </div>

  <div class="header">
    <div>
      <h1 class="title">亞東紀念醫院 藥學部｜${esc(station)} 管制藥品結存報表</h1>
      <div class="meta">
        <div>統計區間：<strong>${esc(dayStartStr)}</strong> ～ <strong>${esc(dayEndStr)}</strong></div>
        <div>交班藥師：<strong>${esc(rec.handover_name || '-')}</strong> ｜ 接班藥師：<strong>${esc(rec.receiver_name || '-')}</strong></div>
      </div>
    </div>
    <div class="sign-box">
      <div class="sign-title">接班藥師蓋章</div>
      <div></div>
    </div>
  </div>

  <div class="section-title">一、管制藥品結存彙總（前班結存基準：${esc(dayStartStr)}）</div>
  <table>
    <thead>
      <tr>
        <th style="width:4%;">序</th>
        <th style="width:9%;">藥品代碼</th>
        <th style="width:9%;">批價代碼</th>
        <th style="width:24%;">管制藥品名稱</th>
        <th style="width:7%;">前班結存</th>
        <th style="width:8%;">本日出庫<br>(調撥)</th>
        <th style="width:8%;">本日入庫<br>(調撥)</th>
        <th style="width:8%;">本日出庫<br>(調劑)</th>
        <th style="width:8%;">本日入庫<br>(退藥)</th>
        <th style="width:8%;">當班結存</th>
        <th style="width:7%;">實體點交</th>
      </tr>
    </thead>
    <tbody>
      ${summaryRowsHtml || '<tr><td colspan="11" style="text-align:center;">無管制藥品資料</td></tr>'}
    </tbody>
  </table>

  <div class="page-break">
    <div class="header">
      <div>
        <h1 class="title">亞東紀念醫院 藥學部｜${esc(station)} 管制藥品調劑／異動明細</h1>
        <div class="meta">
          <div>統計區間：<strong>${esc(dayStartStr)}</strong> ～ <strong>${esc(dayEndStr)}</strong>（不含已作廢紀錄，依時間由小至大）</div>
          <div>交班藥師：<strong>${esc(rec.handover_name || '-')}</strong> ｜ 接班藥師：<strong>${esc(rec.receiver_name || '-')}</strong></div>
        </div>
      </div>
      <div class="sign-box">
        <div class="sign-title">接班藥師蓋章</div>
        <div></div>
      </div>
    </div>

    <table>
      <thead>
        <tr>
          <th style="width:3.5%;">序</th>
          <th style="width:10.5%;">時間</th>
          <th style="width:7.5%;">工作項目</th>
          <th style="width:6.5%;">藥師姓名</th>
          <th style="width:7.5%;">藥品代碼</th>
          <th style="width:17.5%;">藥品名稱</th>
          <th style="width:6.5%;">領藥號</th>
          <th style="width:6.5%;">退藥號</th>
          <th style="width:6.5%;">病歷號</th>
          <th style="width:6.5%;">撥出單位</th>
          <th style="width:6.5%;">撥入單位</th>
          <th style="width:4.5%;">支出<br>數量</th>
          <th style="width:4.5%;">收入<br>數量</th>
          <th style="width:5%;">結存量</th>
          <th style="width:5.5%;">覆核<br>狀態</th>
          <th style="width:7.5%;">備註</th>
        </tr>
      </thead>
      <tbody>
        ${detailRowsHtml}
      </tbody>
    </table>
  </div>

  <script>
    window.addEventListener('load', () => {
      setTimeout(() => { window.print(); }, 200);
    });
  </script>
</body>
</html>`;

        const win = window.open('', '_blank');
        if (!win) {
            await Swal.fire('無法開啟視窗', '請允許瀏覽器開啟彈出視窗以產生 PDF 報表', 'warning');
            return;
        }
        win.document.open();
        win.document.write(htmlDoc);
        win.document.close();
    };

    window.exportTransferSummaryCsv = function (rows) {
        const list = Array.isArray(rows) ? rows : [];
        if (!list.length) {
            Swal.fire('無資料', '目前沒有可匯出的明細', 'info');
            return;
        }
        const todayStr = getTaipeiTodayStr();
        const headers = ['時間（台灣）', '撥出單位', '撥入單位', '領藥號/退藥號', '病歷號', '處方日期', '藥品代碼', '藥品名稱', '數量', '藥師', 'SAP狀態', '紀錄狀態'];
        const csvRows = list.map(r => {
            const isReturn = String(r.action_type || '').includes('退藥') || Number(r.quantity) > 0;
            const orderNo = String((isReturn ? (r.return_no || r.prescribe_no) : (r.prescribe_no || r.return_no)) || '').trim() || '-';
            const pDate = String(r.prescribe_date || '').trim();
            const nonToday = (!pDate || pDate === todayStr) ? '-' : pDate;
            const sapLabel = r.record_status === '已作廢' ? '已作廢' : ((r.sap_status || '').trim() || '待處理');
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
                sapLabel,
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
        const headers = ['時間（台灣）', '撥出單位', '撥入單位', '藥品代碼', '批價代碼', '藥品名稱', '數量', '藥師', 'SAP狀態', '備註'];
        const csvRows = list.map(r => {
            const st = r.record_status === '已作廢' ? '已作廢' : ((r.sap_status || '').trim() || '待處理');
            return [
                toTaipeiTimeStr(r.created_at),
                r.out_dept || '',
                r.in_dept || '',
                r.inv_code || '',
                r.price_code || '',
                r.drug_name || '',
                r.quantity ?? '',
                r.operator_name || '',
                st,
                r.sap_reason || r.remark || ''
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
        const headers = ['時間（台灣）', '分類', '項目', '處方日期', '領藥號/退藥號', '病歷號', '藥品代碼', '藥品名稱', '數量', '結存量', '藥師', '紀錄狀態', '覆核狀態', '覆核備註'];
        const csvRows = list.map(r => {
            const voided = r.record_status === '已作廢';
            const cat = String(r.record_category || '').trim() === '調撥' || String(r.action_type || '').includes('調撥')
                ? '調撥管制藥'
                : ((String(r.action_type || '').includes('退藥') || Number(r.quantity) > 0) ? '退藥' : '調劑');
            const isReturn = cat === '退藥';
            const orderNo = String((isReturn ? (r.return_no || r.prescribe_no) : (r.prescribe_no || r.return_no)) || '').trim() || '-';
            const pDate = String(r.prescribe_date || '').trim();
            const nonToday = (!pDate || pDate === todayStr) ? '-' : pDate;
            const balCsv = voided ? '-' : (r.balance_after ?? '-');
            const revText = voided ? '免覆核' : ((r.sap_status || '').trim() || '待處理');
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
                revText,
                voided ? '' : (r.sap_reason || '')
            ];
        });
        const station = getCurrentStationName() || '全部';
        triggerCsvDownload(`覆核管制藥_${station}_${todayStr}.csv`, headers, csvRows);
    };

    window.exportCtrlQueryCsv = function (rows, resolveShiftSegmentFn) {
        const list = Array.isArray(rows) ? rows : [];
        if (!list.length) {
            Swal.fire('無資料', '目前沒有可匯出的紀錄', 'info');
            return;
        }
        const todayStr = getTaipeiTodayStr();
        const headers = ['班別分段', '時間（台灣）', '單位', '撥出', '撥入', '作業類別', '工作項目', '處方日期', '領藥號/退藥號', '病歷號', '藥品代碼', '藥品名稱', '數量', '結存量', '藥師', '紀錄狀態', '覆核狀態'];
        const csvRows = list.map(r => {
            const voided = r.record_status === '已作廢';
            const cat = String(r.record_category || '').trim() === '調撥' || String(r.action_type || '').includes('調撥')
                ? '調撥管制藥'
                : ((String(r.action_type || '').includes('退藥') || Number(r.quantity) > 0) ? '退藥' : '調劑');
            const isReturn = cat === '退藥';
            const orderNo = String((isReturn ? (r.return_no || r.prescribe_no) : (r.prescribe_no || r.return_no)) || '').trim() || '-';
            const pDate = String(r.prescribe_date || '').trim();
            const nonToday = (!pDate || pDate === todayStr) ? '-' : pDate;
            const balCsv = voided ? '-' : (r.balance_after ?? '-');
            const revText = voided ? '免覆核' : ((r.sap_status || '').trim() || '待處理');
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
                revText
            ];
        });
        triggerCsvDownload(`管制藥紀錄查詢_${todayStr}.csv`, headers, csvRows);
    };

    window.exportCsv = triggerCsvDownload;
})();
