import React, { useState } from 'react';
import { usePWAInstall } from '../lib/usePWAInstall';
import { Smartphone, Download, CheckCircle, Sparkles } from 'lucide-react';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showPromptModal, setShowPromptModal] = useState(false);
  const [installing, setInstalling] = useState(false);

  // If already running as an installed PWA, hide the button
  if (isInstalled) {
    return null;
  }

  const handleInstallClick = async () => {
    if (isInstallable) {
      setInstalling(true);
      const success = await install();
      setInstalling(false);
      if (success) return;
    }
    setShowPromptModal(true);
  };

  return (
    <>
      <button
        onClick={handleInstallClick}
        disabled={installing}
        className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white transition flex items-center justify-center gap-1.5 text-xs font-extrabold shadow-md cursor-pointer disabled:opacity-50"
        title="Instalar Aplicativo Oficial na Tela Inicial"
      >
        <Download className="w-4 h-4 shrink-0 animate-bounce text-blue-100" />
        <Smartphone className="w-4 h-4 shrink-0 hidden sm:inline" />
        <span>{installing ? "INSTALANDO..." : "INSTALAR APP"}</span>
      </button>

      {showPromptModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4 animate-fadeIn">
          <div className="w-full max-w-md rounded-2xl bg-slate-900 border border-slate-700 p-6 shadow-2xl text-slate-100 relative">
            <div className="flex items-center gap-3 mb-4">
              <div className="w-12 h-12 rounded-2xl bg-blue-600/25 border border-blue-500/40 flex items-center justify-center text-blue-400">
                <Sparkles className="w-6 h-6 animate-pulse" />
              </div>
              <div>
                <h3 className="text-base font-black tracking-tight">Instalar Aplicativo</h3>
                <p className="text-xs text-slate-400">Adicione Minha Assistência.Tech à tela inicial</p>
              </div>
            </div>

            <div className="space-y-3 text-sm text-slate-300 bg-slate-800/60 p-4 rounded-xl border border-slate-700/60 mb-5">
              {isIOS ? (
                <>
                  <p className="font-bold text-amber-400">Como instalar no iPhone / iPad (Safari):</p>
                  <ol className="list-decimal list-inside space-y-1.5 text-xs text-slate-300">
                    <li>Toque no ícone de <strong>Compartilhar</strong> na barra do navegador.</li>
                    <li>Selecione <strong>Adicionar à Tela de Início</strong>.</li>
                    <li>Confirme em <strong>Adicionar</strong>. O ícone aparecerá na sua tela inicial como um app normal!</li>
                  </ol>
                </>
              ) : (
                <>
                  <p className="font-bold text-blue-400">Instalação na Tela Inicial:</p>
                  <p className="text-xs text-slate-300">
                    Para instalar o aplicativo oficial com ícone na tela inicial do seu celular ou computador:
                  </p>
                  <ol className="list-decimal list-inside space-y-1.5 text-xs text-slate-300 mt-2">
                    <li>Abra o menu do seu navegador (três pontinhos no canto superior).</li>
                    <li>Toque em <strong>Instalar aplicativo</strong> ou <strong>Adicionar à tela inicial</strong>.</li>
                    <li>O atalho oficial será criado instantaneamente!</li>
                  </ol>
                </>
              )}
            </div>

            <button
              onClick={() => setShowPromptModal(false)}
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
