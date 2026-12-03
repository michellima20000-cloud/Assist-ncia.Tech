import React, { useState } from 'react';
import { usePWAInstall } from '../lib/usePWAInstall';
import { Smartphone, Download, CheckCircle } from 'lucide-react';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, install } = usePWAInstall();
  const [installing, setInstalling] = useState(false);
  const [successMsg, setSuccessMsg] = useState(false);

  // If already running as an installed PWA, hide the button
  if (isInstalled) {
    return null;
  }

  const handleInstallClick = async () => {
    setInstalling(true);
    if (isInstallable) {
      const res = await install();
      if (res) {
        setInstalling(false);
        setSuccessMsg(true);
        setTimeout(() => setSuccessMsg(false), 4000);
        return;
      }
    }

    // Automatically generate and download a standalone web application launcher package for immediate use
    const appUrl = window.location.origin + window.location.pathname;
    const launcherHtml = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="UTF-8">
<title>Minha Assistência.Tech</title>
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="manifest" href="${window.location.origin}/manifest.webmanifest">
<style>
body { font-family: system-ui, -apple-system, sans-serif; background: #0b0f17; color: white; display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100vh; margin: 0; text-align: center; padding: 20px; }
.card { background: #1e293b; border: 1px solid #334155; padding: 32px; border-radius: 24px; max-width: 400px; width: 100%; box-shadow: 0 20px 25px -5px rgb(0 0 0 / 0.5); }
.btn { display: inline-block; margin-top: 20px; background: #2563eb; color: white; font-weight: bold; padding: 14px 28px; border-radius: 12px; text-decoration: none; transition: background 0.2s; box-shadow: 0 4px 6px -1px rgb(37 99 235 / 0.3); }
.btn:hover { background: #1d4ed8; }
p { color: #94a3b8; font-size: 14px; line-height: 1.5; margin-top: 12px; }
</style>
</head>
<body>
<div class="card">
  <h2>Minha Assistência.Tech</h2>
  <p>Aplicativo de gestão de assistência técnica pronto para uso!</p>
  <a href="${appUrl}" class="btn" target="_blank">Abrir Aplicativo</a>
</div>
<script>
  setTimeout(function() {
    window.location.href = "${appUrl}";
  }, 300);
</script>
</body>
</html>`;

    const blob = new Blob([launcherHtml], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'MinhaAssistenciaTech.html';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    setInstalling(false);
    setSuccessMsg(true);
    setTimeout(() => setSuccessMsg(false), 4000);
  };

  return (
    <>
      <button
        onClick={handleInstallClick}
        disabled={installing}
        className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white transition flex items-center justify-center gap-1.5 text-xs font-extrabold shadow-md cursor-pointer disabled:opacity-50"
        title="Baixar e Criar Atalho do Aplicativo Automaticamente"
      >
        <Download className="w-4 h-4 shrink-0 animate-bounce text-blue-100" />
        <Smartphone className="w-4 h-4 shrink-0 hidden sm:inline" />
        <span>{installing ? "BAIXANDO..." : successMsg ? "BAIXADO!" : "BAIXAR APP"}</span>
      </button>

      {successMsg && (
        <div className="fixed bottom-6 right-6 z-50 bg-emerald-600 text-white px-4 py-3 rounded-xl shadow-2xl flex items-center gap-2 text-xs font-bold animate-bounce">
          <CheckCircle className="w-5 h-5" />
          <span>Aplicativo baixado com sucesso! Abra o arquivo baixado para iniciar.</span>
        </div>
      )}
    </>
  );
};
