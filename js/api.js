// js/api.js
// ⚠️ 部署後請將此網址改為您的 Cloudflare Worker 網址
const WORKER_API_URL = "https://femh-transfer-dispense-api.femhpwise.com/";

window.API = {
    async get(action, params = {}) {
        const url = new URL(WORKER_API_URL);
        url.searchParams.set("action", action);
        Object.entries(params).forEach(([k, v]) => {
            if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, v);
        });
        const res = await fetch(url.toString(), { method: "GET" });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "API 讀取失敗");
        return data;
    },

    async post(action, payload = {}) {
        const res = await fetch(WORKER_API_URL, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action, ...payload })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "API 寫入失敗");
        return data;
    },

    escapeHtml(str) {
        if (str === null || str === undefined) return "";
        return String(str)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    },

    downloadCSV(filename, headers, rows) {
        const escapeCell = (val) => {
            const s = val === null || val === undefined ? "" : String(val);
            return `"${s.replace(/"/g, '""')}"`;
        };
        const csvLines = [
            headers.map(escapeCell).join(","),
            ...rows.map(r => r.map(escapeCell).join(","))
        ];
        const bom = "\uFEFF";
        const blob = new Blob([bom + csvLines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
        const link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    }
};
