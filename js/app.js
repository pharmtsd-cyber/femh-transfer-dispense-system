async function handleLogin() {
    if (isLoggingIn) return;

    const empIdEl = document.getElementById('empIdInput');
    const pwdEl = document.getElementById('pwdInput');
    const loginBtn = document.getElementById('loginBtn');

    const empId = (empIdEl?.value || "").trim().toUpperCase();
    const password = (pwdEl?.value || "").trim();
    const station = document.getElementById('stationSelect')?.value || "門診藥局";

    if (!empId || !password) {
        alert("請輸入員工編號與密碼");
        resetLoginInputsAndFocus();
        return;
    }

    isLoggingIn = true;
    if (loginBtn) {
        loginBtn.disabled = true;
        loginBtn.innerText = "驗證中...";
    }

    try {
        const res = await API.post("login", { userId: empId, password });
        const user = res.user;
        localStorage.setItem('workStation', station);

        const isAdmin = user.is_admin === '是';
        const isDrugMgmt = (user.department || '').includes('藥品管理組');
        const isSpecial = (user.mgmt_role === '單位主管' || isAdmin);
        const canManageSap = isAdmin || isDrugMgmt;

        window.currentUser = {
            empId: user.user_id,
            name: user.name,
            dept: user.department || "藥學部",
            station,
            isSpecial,
            isAdmin,
            isDrugMgmt,
            canManageSap
        };

        document.getElementById('userNameDisplay').innerText = window.currentUser.name;
        document.getElementById('userDeptDisplay').innerText = window.currentUser.dept;
        document.getElementById('userRoleBadge').innerText = isSpecial ? "管理員" : "藥師";
        document.getElementById('userStationBadge').innerText = `📍 ${station}`;

        const navSapTab = document.getElementById('navSapSummaryTab');

        if (navSapTab) {
            navSapTab.classList.toggle('hidden', !canManageSap);
        }

        const navCtrlListTab = document.getElementById('navCtrlListSetupTab');
        if (navCtrlListTab) {
            navCtrlListTab.classList.toggle('hidden', !isAdmin);
        }

        const navUnitSetupTab = document.getElementById('navUnitSetupTab');
        if (navUnitSetupTab) {
            navUnitSetupTab.classList.toggle('hidden', !isAdmin);
        }

        document.getElementById('headerUserInfo').classList.remove('hidden');
        document.getElementById('loginSection').classList.add('hidden');
        document.getElementById('sidebarToggleBtn')?.classList.remove('hidden');

        window.initOperatorAndDept?.();
        window.initTransferModule?.();
        window.initCtrlDrugSection?.();
        window.initCtrlReturnSection?.();
        window.initCtrlHandoverSection?.();
        window.initCtrlKeyHandoverSection?.();
        window.initExtraModules?.();

        const wrapper = document.querySelector('.wrapper-container');
        if (wrapper) {
            wrapper.className = 'm-0 p-0 w-100';
            wrapper.style.maxWidth = '100%';
        }

        document.getElementById('mainSection').classList.remove('hidden');
        switchTab('transfer');
    } catch (err) {
        alert("❌ 登入失敗：" + err.message);
        resetLoginInputsAndFocus();
    } finally {
        isLoggingIn = false;
        if (loginBtn) {
            loginBtn.disabled = false;
            loginBtn.innerText = "登入驗證";
        }
    }
}
