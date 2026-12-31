// js/barcode_fast_queue.js
(function () {
    const FULL_TO_HALF_MAP = {
        '；': ';', '：': ':', '－': '-', '＿': '_', '＊': '*', '＋': '+',
        '／': '/', '．': '.', '，': ',', '（': '(', '）': ')'
    };

    // 強制保留英數與條碼／批價常見符號（A-Z, 0-9, ;, *, +, -, /, ., :, _, (, )），剔除中文、注音、全形與空白
    function sanitizeAlphanumericBarcode(raw) {
        let s = String(raw ?? '');
        s = s.replace(/[；：－＿＊＋／．，（）]/g, ch => FULL_TO_HALF_MAP[ch] || ch);
        s = s.replace(/[Ａ-Ｚａ-ｚ０-９]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0));
        // 移除注音符號與聲調
        s = s.replace(/[\u3105-\u312F\u02CA\u02C7\u02CB\u02D9]/g, '');
        // 轉大寫並只保留英數與合法條碼/批價符號
        s = s.toUpperCase().replace(/[^A-Z0-9;*+\-/.:_()]/g, '');
        // 依分號切段後移除每一段的空白，並去除多餘連續分號
        const segments = s.split(';').map(seg => seg.replace(/\s+/g, '').trim());
        return segments.join(';').replace(/;{2,}/g, ';').replace(/^;+|;+$/g, '').trim();
    }

    // 處理「同時間刷到兩次」黏成同一字串的情況，拆出第一筆完整條碼與是否偵測到雙刷
    function extractFirstBarcodeFromBurst(rawText) {
        const cleaned = sanitizeAlphanumericBarcode(rawText);
        if (!cleaned) {
            return { barcode: '', isBurstDuplicate: false, rawCleaned: '' };
        }

        // 情況 1：整串剛好由兩段完全相同的字串拼接而成（例如 XXXXXYYYYY）
        if (cleaned.length >= 6 && cleaned.length % 2 === 0) {
            const half = cleaned.length / 2;
            const left = cleaned.slice(0, half);
            const right = cleaned.slice(half);
            if (left === right) {
                return { barcode: left, isBurstDuplicate: true, rawCleaned: cleaned };
            }
        }

        // 情況 2：分號格式中同一筆條碼重複出現（例如 1038391;IRE*D1;80048;2;I2026...;STAT1038391;IRE*D1;...）
        const parts = cleaned.split(';').filter(Boolean);
        if (parts.length >= 4) {
            const firstToken = parts[0];
            for (let i = 1; i < parts.length; i++) {
                // 若某段開頭再次出現與第一段相同的病歷號/單號開頭，視為第二筆條碼黏在後面
                if (firstToken.length >= 5 && parts[i].startsWith(firstToken)) {
                    const tailPrefix = parts[i].slice(0, parts[i].length - firstToken.length);
                    const firstPartList = parts.slice(0, i);
                    if (tailPrefix) firstPartList.push(tailPrefix);
                    return {
                        barcode: firstPartList.join(';'),
                        isBurstDuplicate: true,
                        rawCleaned: cleaned
                    };
                }
            }

            // 若後半段出現與前半段重複的段落序列
            const halfIdx = Math.floor(parts.length / 2);
            if (halfIdx >= 2) {
                const firstHalf = parts.slice(0, halfIdx).join(';');
                const restJoined = parts.slice(halfIdx).join(';');
                if (restJoined.startsWith(firstHalf)) {
                    return {
                        barcode: firstHalf,
                        isBurstDuplicate: true,
                        rawCleaned: cleaned
                    };
                }
            }
        }

        return { barcode: cleaned, isBurstDuplicate: false, rawCleaned: cleaned };
    }

    function parseSegmentedBarcode(rawBarcode) {
        const { barcode: clean, isBurstDuplicate } = extractFirstBarcodeFromBurst(rawBarcode);
        const parts = clean ? clean.split(';').map(p => p.replace(/\s+/g, '').trim()).filter(Boolean) : [];
        return {
            clean,
            parts,
            isBurstDuplicate,
            patientNo: parts[0] || '',
            codeCandidate: parts[1] || clean,
            orderNo: parts[2] || '',
            qtyCandidate: parts[3] || '',
            extraDateToken: parts[4] || '',
            priorityTag: parts[5] || ''
        };
    }

    function createBarcodeScanLock({ inputEl, hostEl, defaultText = '判讀卡控與紀錄中...' }) {
        let overlayEl = null;

        function ensureOverlay() {
            if (!hostEl || overlayEl) return;
            hostEl.classList.add('barcode-scan-host');
            overlayEl = document.createElement('div');
            overlayEl.className = 'barcode-waiting-overlay hidden';
            overlayEl.innerHTML = `
                <span class="spinner-border spinner-border-sm text-danger" role="status" aria-hidden="true"></span>
                <span class="barcode-waiting-text">${defaultText}</span>
            `;
            hostEl.appendChild(overlayEl);
        }

        function lock(text) {
            ensureOverlay();
            if (inputEl) {
                inputEl.readOnly = true;
                inputEl.classList.add('barcode-input-locking');
            }
            if (overlayEl) {
                const txtEl = overlayEl.querySelector('.barcode-waiting-text');
                if (txtEl) txtEl.textContent = text || defaultText;
                overlayEl.classList.remove('hidden');
            }
        }

        function unlock({ clearInput = false, focusInput = true } = {}) {
            if (overlayEl) {
                overlayEl.classList.add('hidden');
            }
            if (inputEl) {
                inputEl.readOnly = false;
                inputEl.classList.remove('barcode-input-locking');
                if (clearInput) inputEl.value = '';
                if (focusInput) {
                    requestAnimationFrame(() => inputEl.focus());
                }
            }
        }

        async function run(asyncFn, { text, clearOnSuccess = false } = {}) {
            if (inputEl?.readOnly) return;
            lock(text);
            let ok = false;
            try {
                const result = await asyncFn();
                ok = true;
                return result;
            } finally {
                unlock({
                    clearInput: ok && clearOnSuccess,
                    focusInput: true
                });
            }
        }

        return { lock, unlock, run };
    }

    window.BarcodeFastQueue = {
        sanitize: sanitizeAlphanumericBarcode,
        extractFirst: extractFirstBarcodeFromBurst,
        parseSegments: parseSegmentedBarcode,
        createLock: createBarcodeScanLock
    };
})();
