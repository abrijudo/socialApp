# Prueba local de voz y pantalla (Windows)

El arnés monta los componentes reales de la sala, controles de voz y vídeo con Vite y crea dos contextos independientes de Chrome. Usa un servidor LiveKit en desarrollo, tokens ficticios y medios sintéticos. No lee `.env`, no usa Supabase ni el backend real y no accede al micro, cámara o escritorio.

1. Instala las dependencias del repositorio en la raíz y en `frontend-v2` con `npm ci`. Ten Chrome instalado.
2. Descarga [LiveKit Server v1.14.0 para Windows x64](https://github.com/livekit/livekit/releases/tag/v1.14.0) del repositorio oficial. Verifica el SHA-256 del ZIP con `Get-FileHash` y compáralo con el archivo `checksums.txt` de la misma versión. Extrae el ejecutable en cualquier carpeta.
3. Ejecuta desde la raíz en PowerShell: `.\scripts\test-voice-local.ps1 -LiveKitServer 'C:\ruta\livekit-server.exe'`.

La prueba comprueba entrada con micro apagado, activación y recepción de voz, compartir canvas y audio sintéticos, ver/ocultar la transmisión con teclado y mantener la voz al dejar de compartir. Necesita los puertos locales 17880 y 17884, además de los puertos RTC predeterminados del servidor (7881/TCP y 7882/UDP). El lanzador apaga su proceso al terminar. No valida login, captura nativa de Electron/WASAPI, Krisp, hardware, calidad de red ni dos equipos distintos.

