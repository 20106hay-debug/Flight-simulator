import React from 'react';
import { reportBootError } from '../utils/bootProgress';

interface AppErrorBoundaryProps {
  children: React.ReactNode;
}

interface AppErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

const KNOWN_STORAGE_KEYS = [
  'sim_credits',
  'sim_unlocked_jets',
  'sim_current_jet',
  'sim_upgrades',
  'sim_paints',
  'sim_open_map_prefs_v1',
  'sim_achievements_v1',
];

export class AppErrorBoundary extends React.Component<
  AppErrorBoundaryProps,
  AppErrorBoundaryState
> {
  public state: AppErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
  };

  public static getDerivedStateFromError(error: unknown): AppErrorBoundaryState {
    const message =
      error instanceof Error
        ? error.message
        : typeof error === 'string'
        ? error
        : '未知的執行階段錯誤';
    return {
      hasError: true,
      errorMessage: message,
    };
  }

  public componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('[AppErrorBoundary]', error, info?.componentStack);
    const componentHint = info?.componentStack
      ?.split('\n')
      .map((line) => line.trim())
      .find(Boolean);
    reportBootError(
      error?.message || 'React 介面渲染發生異常',
      componentHint
    );
  }

  private handleRetry = (): void => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  private handleResetAndReload = (): void => {
    try {
      for (const key of KNOWN_STORAGE_KEYS) {
        window.localStorage?.removeItem(key);
      }
    } catch {
      // Ignore storage access errors in private mode
    }
    window.location.reload();
  };

  public render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        <div
          data-testid="app-error-boundary-fallback"
          className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950 p-4 text-zinc-100 font-mono"
        >
          <div className="w-full max-w-md rounded-2xl border-2 border-amber-400/70 bg-zinc-900/95 p-5 shadow-2xl space-y-4">
            <div className="text-xs font-bold tracking-widest text-amber-400 uppercase">
              FLIGHT SYSTEM RECOVERY · 防白屏保護機制
            </div>
            <h1 className="text-lg font-black text-white">
              模擬器畫面發生異常，已攔截避免白屏
            </h1>
            <p className="text-xs text-zinc-300 leading-relaxed break-words bg-black/50 border border-zinc-800 rounded-lg p-2.5">
              {this.state.errorMessage || '請嘗試重新載入模擬器或清除本機設定暫存。'}
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={this.handleRetry}
                className="flex-1 min-h-[40px] px-3 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-black transition-colors"
              >
                重新啟動畫面
              </button>
              <button
                type="button"
                onClick={this.handleResetAndReload}
                className="flex-1 min-h-[40px] px-3 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-600 text-zinc-200 text-xs font-bold transition-colors"
              >
                重設暫存並重新整理
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
