import React, { useState } from 'react';
import { usePWAInstall } from '../lib/usePWAInstall';
import { Smartphone, Download, Sparkles, X } from 'lucide-react';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [installing, setInstalling] = useState(false);
  const [showModal, setShowModal] = useState(false);

  // If already running as an installed PWA, hide the button
  if (isInstalled) {
    return null;
  }

  const handleInstallClick = async () => {
    setInstalling(true);
    if (isInstallable) {
      const res = await install();
      setInstalling(false);
      if (res) return;
    }
    setInstalling(false);
    setShowModal(true);
  };

  return (
    <>
      <button
        onClick={handleInstallClick}
        disabled={installing}
        className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white transition flex items-center justify-center gap-1.5 text-xs font-extrabold shadow-md cursor-pointer disabled:opacity-50"
        title="Baixar e Instalar Aplicativo Oficial"
      >
        <Download className="w-4 h-4 shrink-0 animate-bounce text-blue-100" />
        <Smartphone className="w-4 h-4 shrink-0 hidden sm:inline" />
        <span>{installing ? "INSTALANDO..." : "BAIXAR APP"}</span>
      </button>

      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-xs p-4 animate-fadeIn">
          <div className="w-full max-w-md rounded-2xl bg-slate-900 border border-slate-700 p-6 shadow-2xl text-slate-100 relative">
            <button
              onClick={() => setShowModal(false)}
              className="absolute top-4 right-4 text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-3 mb-4">
              <div className="w-12 h-12 rounded-2xl bg-blue-600/25 border border-blue-500/40 flex items-center justify-center text-blue-400">
                <Sparkles className="w-6 h-6 animate-pulse" />
              </div>
              <div>
                <h3 className="text-base font-black tracking-tight">Baixar Aplicativo Oficial</h3>
                <p className="text-xs text-slate-400">Instalação direta na tela inicial do dispositivo</p>
              </div>
            </div>

            <div className="space-y-3 text-sm text-slate-300 bg-slate-800/60 p-4 rounded-xl border border-slate-700/60 mb-5">
              {isIOS ? (
                <p className="text-xs text-slate-300">
                  No iPhone/iPad, abra o menu <strong>Compartilhar</strong> do Safari e selecione <strong>Adicionar à Tela de Início</strong> para instalar o aplicativo.
                </p>
              ) : (
                <p className="text-xs text-slate-300">
                  Para instalar o aplicativo oficial com ícone dedicado na tela inicial, toque no menu do seu navegador (três pontinhos no canto superior) e selecione <strong>Instalar aplicativo</strong> ou <strong>Adicionar à tela inicial</strong>.
                </p>
              )}
            </div>

            <button
              onClick={() => setShowModal(false)}
              className="w-full rounded-xl bg-blue-600 hover:bg-blue-700 py-2.5 text-xs font-extrabold text-white transition shadow-md cursor-pointer"
            >
              Entendido
            </button>
          </div>
        </div>
      )}
    </>
  );
};
