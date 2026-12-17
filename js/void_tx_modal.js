// js/void_tx_modal.js
(function () {
    function getDefaultVoidPharmacist() {
        const empId = (window.currentUser?.empId || '').trim();
        const name = (window.currentUser?.name || '').trim();
        if (empId) return { empId, name };
        return { empId: '', name: '' };
    }

    async function promptVoidTransactionAuth() {
        const defOp = getDefaultVoidPharmacist();
        let selectedOp = defOp.empId ? { ...defOp } : null;
        let activeIdx = -1;

        const result = await Swal.fire({
            title: '作廢紀錄驗證',
            html: `
                <div class="text-start">
                    <div class="mb-3 position-relative">
                        <label for="swalVoidOpInput" class="form-label small fw-bold mb-1">操作藥師（可輸入姓名／員編，↑↓ 選取，Enter 確認）</label>
                        <input type="text" id="swalVoidOpInput" class="form-control form-control-sm" autocomplete="off"
                            value="${defOp.empId ? API.escapeHtml(`${defOp.name} (${defOp.empId})`) : ''}"
                            placeholder="輸入姓名或員編...">
                        <div id="swalVoidOpDropdown" class="border rounded bg-white shadow-sm mt-1" style="max-height: 160px; overflow-y: auto; display: none;"></div>
                        <div id="swalVoidOpSelectedText" class="small text-primary fw-bold mt-1">
                            ${defOp.empId ? `已選藥師：${API.escapeHtml(defOp.name)} (${API.escapeHtml(defOp.empId)})` : '尚未選擇藥師'}
                        </div>
                    </div>
                    <div class="mb-3">
                        <label for="swalVoidPwdInput" class="form-label small fw-bold mb-1">藥師密碼</label>
                        <input type="password" id="swalVoidPwdInput" class="form-control form-control-sm" autocomplete="new-password" placeholder="請輸入密碼後按 Enter">
                    </div>
                    <div class="mb-1">
                        <label for="swalVoidReasonInput" class="form-label small fw-bold text-danger mb-1">作廢理由（不可空白）</label>
                        <input type="text" id="swalVoidReasonInput" class="form-control form-control-sm" autocomplete="off" value="輸入錯誤" placeholder="請輸入作廢理由">
                    </div>
                </div>
            `,
            showCancelButton: true,
            confirmButtonText: '確認作廢',
            cancelButtonText: '取消',
            confirmButtonColor: '#dc3545',
            focusConfirm: false,
            didOpen: () => {
                const opInput = document.getElementById('swalVoidOpInput');
                const dropdown = document.getElementById('swalVoidOpDropdown');
                const selText = document.getElementById('swalVoidOpSelectedText');
                const pwdInput = document.getElementById('swalVoidPwdInput');
                const reasonInput = document.getElementById('swalVoidReasonInput');

                let currentMatches = [];

                const renderMatches = (list) => {
                    currentMatches = list;
                    activeIdx = list.length > 0 ? 0 : -1;
                    if (!list.length) {
                        dropdown.style.display = 'none';
                        dropdown.innerHTML = '';
                        return;
                    }
                    dropdown.innerHTML = list.map((u, idx) => `
                        <div class="px-2 py-1 small border-bottom ${idx === activeIdx ? 'bg-primary text-white' : ''}"
                             data-idx="${idx}" style="cursor: pointer;">
                            <strong>${API.escapeHtml(u.name)}</strong> (${API.escapeHtml(u.empId)})
                        </div>
                    `).join('');
                    dropdown.style.display = 'block';

                    dropdown.querySelectorAll('[data-idx]').forEach(el => {
                        el.addEventListener('click', () => {
                            const idx = parseInt(el.getAttribute('data-idx'), 10);
                            chooseUser(currentMatches[idx]);
                        });
                    });
                };

                const updateHighlight = () => {
                    dropdown.querySelectorAll('[data-idx]').forEach((el, idx) => {
                        const isSel = idx === activeIdx;
                        el.classList.toggle('bg-primary', isSel);
                        el.classList.toggle('text-white', isSel);
                        if (isSel) el.scrollIntoView({ block: 'nearest' });
                    });
                };

                const chooseUser = (u) => {
                    if (!u) return;
                    selectedOp = { empId: u.empId, name: u.name };
                    opInput.value = `${u.name} (${u.empId})`;
                    selText.textContent = `已選藥師：${u.name} (${u.empId})`;
                    dropdown.style.display = 'none';
                    currentMatches = [];
                    activeIdx = -1;
                    setTimeout(() => {
                        pwdInput?.focus();
                        pwdInput?.select();
                    }, 30);
                };

                opInput?.addEventListener('input', () => {
                    const q = (opInput.value || '').trim().toUpperCase();
                    if (!q) {
                        renderMatches([]);
                        return;
                    }
                    const users = (window.realUserDB || []).filter(u =>
                        (u.empId || '').toUpperCase().includes(q) ||
                        (u.name || '').toUpperCase().includes(q)
                    ).slice(0, 10);
                    renderMatches(users);
                });

                opInput?.addEventListener('keydown', (e) => {
                    if (e.key === 'ArrowDown' && currentMatches.length) {
                        e.preventDefault();
                        activeIdx = (activeIdx + 1) % currentMatches.length;
                        updateHighlight();
                    } else if (e.key === 'ArrowUp' && currentMatches.length) {
                        e.preventDefault();
                        activeIdx = (activeIdx - 1 + currentMatches.length) % currentMatches.length;
                        updateHighlight();
                    } else if (e.key === 'Enter') {
                        e.preventDefault();
                        if (currentMatches.length) {
                            chooseUser(currentMatches[activeIdx >= 0 ? activeIdx : 0]);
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

                reasonInput?.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter') {
                        e.preventDefault();
                    }
                });

                setTimeout(() => {
                    opInput?.focus();
                    opInput?.select();
                }, 60);
            },
            preConfirm: () => {
                const opInput = document.getElementById('swalVoidOpInput');
                const pwdInput = document.getElementById('swalVoidPwdInput');
                const reasonInput = document.getElementById('swalVoidReasonInput');

                if (!selectedOp?.empId && opInput?.value) {
                    const raw = opInput.value.trim();
                    const matchCode = raw.match(/\(([^)]+)\)/)?.[1] || raw;
                    const found = (window.realUserDB || []).find(u =>
                        (u.empId || '').toUpperCase() === matchCode.toUpperCase() ||
                        (u.name || '').toUpperCase() === raw.toUpperCase()
                    );
                    if (found) {
                        selectedOp = { empId: found.empId, name: found.name };
                    }
                }

                const pwd = (pwdInput?.value || '').trim();
                const reason = (reasonInput?.value || '').trim();

                if (!selectedOp?.empId) {
                    Swal.showValidationMessage('請先選擇操作藥師');
                    opInput?.focus();
                    return false;
                }
                if (!pwd) {
                    Swal.showValidationMessage('請輸入藥師密碼');
                    pwdInput?.focus();
                    return false;
                }
                if (!reason) {
                    Swal.showValidationMessage('作廢理由不可空白');
                    reasonInput?.focus();
                    return false;
                }

                return {
                    operator_id: selectedOp.empId,
                    operator_name: selectedOp.name,
                    password: pwd,
                    reason
                };
            }
        });

        return result.isConfirmed ? result.value : null;
    }

    async function verifyPharmacistPassword(empId, password) {
        const res = await API.post('login', { userId: empId, password });
        if (!res || !res.user) {
            throw new Error('藥師帳號或密碼驗證失敗');
        }
        return res.user;
    }

    window.voidTransactionWithAuth = async function (txId, onSuccess) {
        const auth = await promptVoidTransactionAuth();
        if (!auth) return;

        Swal.fire({
            title: '驗證並作廢中...',
            allowOutsideClick: false,
            allowEscapeKey: false,
            didOpen: () => Swal.showLoading()
        });

        try {
            await verifyPharmacistPassword(auth.operator_id, auth.password);
            await API.post('updateTransactionStatus', {
                id: txId,
                mode: 'void',
                reason: auth.reason,
                operator_id: auth.operator_id,
                operator_name: auth.operator_name
            });
            if (typeof onSuccess === 'function') {
                await onSuccess();
            }
            await Swal.fire({
                icon: 'success',
                title: '已完成作廢留檔',
                timer: 1200,
                showConfirmButton: false
            });
        } catch (err) {
            await Swal.fire('作廢失敗', err.message || '驗證或作廢失敗', 'error');
        }
    };

    window.showVoidDetailModal = function (voidName, voidEmpId, voidTime, voidReason) {
        const who = [voidName, voidEmpId ? `(${voidEmpId})` : ''].filter(Boolean).join(' ') || '未記錄';
        const when = voidTime || '未記錄';
        const reason = voidReason || '無';
        Swal.fire({
            icon: 'info',
            title: '作廢詳細紀錄',
            html: `
                <div class="text-start small">
                    <div class="mb-2"><strong>作廢藥師：</strong>${API.escapeHtml(who)}</div>
                    <div class="mb-2"><strong>作廢時間：</strong><span class="font-monospace">${API.escapeHtml(when)}</span></div>
                    <div class="mb-0"><strong>作廢理由：</strong><span class="text-danger fw-bold">${API.escapeHtml(reason)}</span></div>
                </div>
            `,
            confirmButtonText: '關閉'
        });
    };

    window.canVoidTransactionRow = function (r) {
        if (!r) return false;
        if (r.record_status === '已作廢') return false;
        const revSt = String(r.review_status || '').trim();
        const sapSt = String(r.sap_status || '').trim();
        if (revSt === '已覆核' || revSt === '異常') return false;
        if (sapSt === '已入SAP' || sapSt === '未入SAP') return false;
        return true;
    };

    window.renderVoidOrDetailActionBtn = function (r, voidClickHandlerJs, btnClass = 'btn-outline-danger') {
        if (r && r.record_status === '已作廢') {
            return `<button type="button" class="btn btn-sm btn-outline-secondary py-0 px-2" onclick="showVoidDetailModal('${API.escapeHtml(r.void_name || '')}','${API.escapeHtml(r.void_emp_id || '')}','${API.escapeHtml(String(r.updated_at || ''))}','${API.escapeHtml(r.void_reason || '')}')">詳細</button>`;
        }
        if (window.canVoidTransactionRow(r)) {
            return `<button type="button" class="btn btn-sm ${btnClass} py-0 px-2" onclick="${voidClickHandlerJs}">作廢</button>`;
        }
        const sapSt = String(r?.sap_status || '').trim();
        if (sapSt === '已入SAP' || sapSt === '未入SAP') {
            const cls = sapSt === '已入SAP' ? 'bg-success' : 'bg-warning text-dark';
            return `<span class="badge ${cls}">${API.escapeHtml(sapSt)}</span>`;
        }
        const revSt = String(r?.review_status || '').trim();
        if (revSt === '已覆核' || revSt === '異常') {
            const cls = revSt === '已覆核' ? 'bg-success' : 'bg-warning text-dark';
            return `<span class="badge ${cls}">${API.escapeHtml(revSt)}</span>`;
        }
        return '-';
    };
})();
```[cite: 12]

如果你要接著改定義 `checkHandoverUnreviewedBlock` 的那支檔案，把那段貼上來我幫你一起對齊。
