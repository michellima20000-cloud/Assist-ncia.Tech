import React, { useState } from 'react';
import { usePWAInstall } from '../lib/usePWAInstall';
import { Download, Smartphone, X } from 'lucide-react';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  // If already running as an installed PWA, hide the button
  if (isInstalled) {
    return null;
  }

  // Chromium / Android / Desktop flow (when beforeinstallprompt fired)
  if (isInstallable) {
    return (
      <button
        onClick={install}
        className="px-2.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white transition flex items-center justify-center gap-1.5 text-xs font-extrabold shadow-sm cursor-pointer"
        title="Baixar e Instalar Aplicativo (PWA)"
      >
        <Download className="w-4 h-4 shrink-0 animate-bounce" />
        <span className="hidden sm:inline">BAIXAR APP</span>
      </button>
    );
  }

  // iOS Safari flow or fallback button so users always have a way to install or see instructions
  return (
    <>
      <button
        onClick={() => setShowIOSGuide(true)}
        className="px-2.5 py-1.5 rounded-xl bg-blue-600/30 hover:bg-blue-600/50 border border-blue-400/40 text-blue-100 transition flex items-center justify-center gap-1.5 text-xs font-extrabold cursor-pointer"
        title="Instalar Sistema como Aplicativo no Celular ou Computador"
      >
        <Smartphone className="w-4 h-4 shrink-0 text-blue-200" />
        <span className="hidden sm:inline">INSTALAR APP</span>
      </button>

      {showIOSGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4 animate-fadeIn">
          <div className="w-full max-w-md rounded-2xl bg-slate-900 border border-slate-700 p-6 shadow-2xl text-slate-100 relative">
            <button
              onClick={() => setShowIOSGuide(false)}
              className="absolute top-4 right-4 text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition"
              aria-label="Fechar"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-3 mb-4">
              <div className="w-12 h-12 rounded-2xl bg-blue-600/20 border border-blue-500/30 flex items-center justify-center text-blue-400">
                <Smartphone className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-base font-black tracking-tight">Instalar Sistema como App</h3>
                <p className="text-xs text-slate-400">Acesse rapidamente direto da tela inicial</p>
              </div>
            </div>

            {isIOS ? (
              <div className="space-y-3 text-sm text-slate-300 bg-slate-800/60 p-4 rounded-xl border border-slate-700/60">
                <p className="font-bold text-amber-400">Como instalar no iPhone / iPad (Safari):</p>
                <ol className="list-decimal list-inside space-y-2 text-xs">
                  <li>Toque no botão <strong>Compartilhar</strong> (ícone com seta para cima) na barra inferior do Safari.</li>
                  <li>Role o menu para baixo e toque em <strong>Adicionar à Tela de Início</strong>.</li>
                  <li>Confirme tocando em <strong>Adicionar</strong> no canto superior direito.</li>
                </ol>
              </div>
            ) : (
              <div className="space-y-3 text-sm text-slate-300 bg-slate-800/60 p-4 rounded-xl border border-slate-700/60">
                <p className="font-bold text-blue-400">Como instalar no Android / Computador (Chrome / Edge):</p>
                <ol className="list-decimal list-inside space-y-2 text-xs">
                  <li>Clique no menu do navegador (três pontinhos no canto superior direito).</li>
                  <li>Selecione <strong>Instalar aplicativo</strong> ou <strong>Adicionar à tela inicial</strong>.</li>
                  <li>Pronto! O sistema funcionará como um aplicativo dedicado.</li>
                </ol>
              </div>
            )}

            <button
              onClick={() => setShowIOSGuide(false)}
              className="mt-5 w-full rounded-xl bg-blue-600 hover:bg-blue-700 py-2.5 text-xs font-extrabold text-white transition shadow-md cursor-pointer"
            >
              Entendido
            </button>
          </div>
        </div>
      )}
    </>
  );
};
