import React, { useState } from 'react';
import { usePWAInstall } from '../lib/usePWAInstall';
import { Smartphone, Download, X, ExternalLink } from 'lucide-react';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, isInIframe, install } = usePWAInstall();
  const [installing, setInstalling] = useState(false);
  const [showModal, setShowModal] = useState(false);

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
        type="button"
        onClick={handleInstallClick}
        disabled={installing}
        className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white transition flex items-center justify-center gap-1.5 text-xs font-extrabold shadow-md cursor-pointer disabled:opacity-50"
        title="Instalar Aplicativo Oficial na Tela Inicial"
      >
        <Download className="w-4 h-4 shrink-0 text-blue-100" />
        <Smartphone className="w-4 h-4 shrink-0 hidden sm:inline" />
        <span>{installing ? 'INSTALANDO...' : 'BAIXAR APP'}</span>
      </button>

      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-xs p-4 animate-fadeIn">
          <div className="w-full max-w-md rounded-2xl bg-slate-900 border border-slate-700 p-6 shadow-2xl text-slate-100 relative">
            <button
              type="button"
              onClick={() => setShowModal(false)}
              className="absolute top-4 right-4 text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-3 mb-4">
              <img
                src="/pwa-192x192.png"
                alt="Ícone Minha Assistência.Tech"
                className="w-12 h-12 rounded-2xl border border-blue-500/40 shadow-md shrink-0"
              />
              <div>
                <h3 className="text-base font-black tracking-tight">Instalar Aplicativo Oficial</h3>
                <p className="text-xs text-slate-400">Minha Assistência.Tech na sua tela inicial</p>
              </div>
            </div>

            <div className="space-y-3 text-sm text-slate-300 bg-slate-800/60 p-4 rounded-xl border border-slate-700/60 mb-5">
              {isInIframe ? (
                <div className="space-y-2.5 text-xs text-slate-300 leading-relaxed">
                  <p>
                    Você está visualizando dentro de uma janela incorporada, onde o navegador bloqueia a instalação direta do aplicativo.
                  </p>
                  <p>
                    Abra o endereço do sistema diretamente no <strong>Google Chrome</strong> (ou clique abaixo para abrir fora da janela) e toque em <strong>BAIXAR APP</strong> para instalar o aplicativo completo com ícone oficial.
                  </p>
                  <a
                    href={typeof window !== 'undefined' ? window.location.href : '/'}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-2 inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-blue-600/20 border border-blue-400/40 text-blue-300 hover:bg-blue-600/30 font-bold transition"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Abrir direto no navegador
                  </a>
                </div>
              ) : isIOS ? (
                <ol className="text-xs text-slate-300 space-y-2 list-decimal pl-4 leading-relaxed">
                  <li>Toque no botão <strong>Compartilhar</strong> na barra do Safari.</li>
                  <li>Role até encontrar e toque em <strong>Adicionar à Tela de Início</strong>.</li>
                  <li>Confirme em <strong>Adicionar</strong> para criar o aplicativo com o ícone oficial.</li>
                </ol>
              ) : (
                <ol className="text-xs text-slate-300 space-y-2 list-decimal pl-4 leading-relaxed">
                  <li>Toque no menu do navegador (<strong>três pontinhos</strong> no canto superior direito).</li>
                  <li>Selecione <strong>Instalar aplicativo</strong> (ou <strong>Adicionar à tela inicial &gt; Instalar</strong>).</li>
                  <li>O sistema será instalado automaticamente como aplicativo oficial com ícone na tela inicial e na gaveta de apps.</li>
                </ol>
              )}
            </div>

            <button
              type="button"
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
