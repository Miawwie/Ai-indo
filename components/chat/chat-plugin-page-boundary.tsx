"use client";

// 工坊/扩展插件页的白屏兜底。这两个页面一挂载就渲染插件相关数据，一条损坏
// 数据就能把整页打成白屏——而卸载/禁用/退出安全模式按钮全长在页面里，
// 页面一死用户就永远无法自救（实报：导入工坊插件后两页持久白屏，刷新、
// 清数据均无效）。插件安全模式只跳过代码加载，救不了渲染期崩溃，所以
// 兜底卡片必须自带出路：复制错误详情、一键进安全模式、清空已导入插件。

import { Component, type ErrorInfo, type ReactNode } from "react";
import { setChatPluginSafeMode } from "@/lib/chat-plugin-runtime";
import { saveChatPlugins } from "@/lib/chat-plugin-storage";

type ChatPluginPageBoundaryProps = {
    /** 页面名，用于错误详情与文案（如「工坊」「扩展插件」） */
    page: string;
    onClose?: () => void;
    children: ReactNode;
};

type ChatPluginPageBoundaryState = {
    error: string;
    componentStack?: string;
    copied: boolean;
    confirmClear: boolean;
};

export class ChatPluginPageBoundary extends Component<ChatPluginPageBoundaryProps, ChatPluginPageBoundaryState> {
    state: ChatPluginPageBoundaryState = { error: "", copied: false, confirmClear: false };

    static getDerivedStateFromError(error: unknown): Partial<ChatPluginPageBoundaryState> {
        return { error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) };
    }

    componentDidCatch(error: unknown, info: ErrorInfo): void {
        const message = error instanceof Error ? error.message : String(error);
        console.warn(`[ChatPluginPage] ${this.props.page} Halaman mogok: ${message}`, info.componentStack);
        this.setState({ componentStack: info.componentStack ?? undefined });
    }

    private buildDiagnostics(): string {
        return [
            `halaman: ${this.props.page}`,
            `waktu: ${new Date().toISOString()}`,
            `kesalahan: ${this.state.error}`,
            this.state.componentStack ? `Tumpukan komponen: ${this.state.componentStack}` : "",
        ].filter(Boolean).join("\n");
    }

    private copyDiagnostics = (): void => {
        const text = this.buildDiagnostics();
        void navigator.clipboard?.writeText(text)
            .then(() => this.setState({ copied: true }))
            .catch(() => { window.prompt("Gagal menyalin, harap salin secara manual:", text); });
    };

    private enterSafeMode = (): void => {
        setChatPluginSafeMode(true);
        window.location.reload();
    };

    private clearPlugins = (): void => {
        if (!this.state.confirmClear) {
            this.setState({ confirmClear: true });
            return;
        }
        try { saveChatPlugins([]); } catch { /* ignore */ }
        window.location.reload();
    };

    render(): ReactNode {
        if (!this.state.error) return this.props.children;
        return (
            <div style={{ padding: 20, display: "flex", flexDirection: "column", gap: 12, maxWidth: 420, margin: "0 auto" }}>
                <div className="menu-group" style={{ padding: 16, display: "flex", flexDirection: "column", gap: 8 }}>
                    <span className="menu-label" style={{ fontWeight: 600 }}>「{this.props.page}{" "}“Ada kesalahan pada halaman</span>
                    <span className="menu-desc">
                        Render halaman mogok, biasanya disebabkan oleh data yang rusak dari salah satu plugin yang diimpor. Anda dapat menyalin umpan balik detail kesalahan terlebih dahulu, lalu menggunakan tombol di bawah ini untuk menyelamatkan diri Anda: mode aman akan melewatkan pemuatan semua plugin; jika Anda masih tidak bisa masuk, Anda dapat menghapus plug-in yang diimpor (tidak dapat dipulihkan).
                    </span>
                    <span className="menu-desc" style={{ wordBreak: "break-all", opacity: 0.75 }}>{this.state.error}</span>
                </div>
                <button className="ui-btn ui-btn-outline" onClick={this.copyDiagnostics}>
                    {this.state.copied ? "Disalin dan dapat ditempelkan ke umpan balik" : "Salin detail kesalahan"}
                </button>
                <button className="ui-btn ui-btn-primary" onClick={this.enterSafeMode}>
                    Masuk ke mode aman plugin dan segarkan
                </button>
                <button className="ui-btn ui-btn-outline" style={{ color: "var(--c-danger)" }} onClick={this.clearPlugins}>
                    {this.state.confirmClear ? "Klik lagi untuk mengonfirmasi: hapus semua plugin yang diimpor" : "Hapus plug-in yang diimpor (tidak dapat dipulihkan)"}
                </button>
                {this.props.onClose && (
                    <button className="ui-btn ui-btn-ghost" onClick={this.props.onClose}>kembali</button>
                )}
            </div>
        );
    }
}
