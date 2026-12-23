import { Component } from "react";
import { AlertTriangle, RefreshCw, RotateCcw } from "lucide-react";

export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: ""
    };
    this.handleReset = this.handleReset.bind(this);
    this.handleReload = this.handleReload.bind(this);
  }

  static getDerivedStateFromError(error) {
    const message =
      error && typeof error.message === "string" && error.message.trim() !== ""
        ? error.message.trim()
        : "Ralat dalaman yang tidak dijangka telah berlaku pada paparan aplikasi.";

    return {
      hasError: true,
      errorMessage: message
    };
  }

  componentDidCatch(error, errorInfo) {
    if (typeof this.props.onError === "function") {
      this.props.onError(error, errorInfo);
    }
  }

  handleReset() {
    this.setState({
      hasError: false,
      errorMessage: ""
    });

    if (typeof this.props.onReset === "function") {
      this.props.onReset();
    }
  }

  handleReload() {
    window.location.reload();
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <main
        role="alert"
        aria-live="assertive"
        className="min-h-dvh w-full bg-surface text-ink flex items-center justify-center p-4 sm:p-6"
      >
        <section className="w-full max-w-lg bg-surface-elevated border border-line rounded-xl shadow-xl p-6 sm:p-8 space-y-6">
          <div className="flex items-start gap-4">
            <div className="shrink-0 p-3 rounded-xl bg-rose-500/10 text-danger border border-rose-500/25">
              <AlertTriangle className="w-6 h-6" aria-hidden="true" />
            </div>
            <div className="min-w-0 space-y-1.5">
              <h1 className="text-lg sm:text-xl font-bold tracking-tight text-ink">
                Ralat Sistem Tidak Dijangka
              </h1>
              <p className="text-sm text-ink-muted leading-relaxed">
                Antaramuka aplikasi mengalami masalah teknikal dan dihentikan buat sementara bagi melindungi kestabilan paparan.
              </p>
            </div>
          </div>

          <div className="rounded-lg bg-surface-muted border border-line p-3.5">
            <p className="text-xs font-semibold uppercase tracking-wider text-ink-muted mb-1">
              Ringkasan Ralat
            </p>
            <p className="text-xs font-mono text-ink break-words leading-relaxed">
              {this.state.errorMessage}
            </p>
          </div>

          <div className="flex flex-col sm:flex-row gap-3 pt-1">
            <button
              type="button"
              onClick={this.handleReset}
              className="min-h-[44px] w-full sm:flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-line bg-surface-elevated hover:bg-surface-muted text-sm font-semibold text-ink transition-colors"
            >
              <RotateCcw className="w-4 h-4" aria-hidden="true" />
              <span>Cuba Semula</span>
            </button>
            <button
              type="button"
              onClick={this.handleReload}
              className="min-h-[44px] w-full sm:flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-accent hover:bg-accent-hover text-sm font-semibold text-white dark:text-slate-950 transition-colors"
            >
              <RefreshCw className="w-4 h-4" aria-hidden="true" />
              <span>Muat Semula Halaman</span>
            </button>
          </div>
        </section>
      </main>
    );
  }
}