ARMHash — Como rodar no Termux (Android) ou em hospedagem Node.js

1) No Termux (Android):
   IMPORTANTE: Use o Termux do F-Droid ou GitHub (o da Play Store esta descontinuado).
   IMPORTANTE: Extraia dentro de ~/armhash (NUNCA dentro de /sdcard ou Downloads).

   Comandos prontos:
     termux-setup-storage
     pkg update -y && pkg install -y unzip
     mkdir -p ~/armhash && cd ~/armhash
     unzip -o ~/storage/downloads/armhash-projeto.zip
     bash instalar-termux.sh

   Depois que ja estiver instalado, para iniciar de novo basta rodar:
     armhash
   E abrir http://localhost:3000 no Chrome (Menu -> Instalar aplicativo).

2) Render / Koyeb / Cloud Run:
   Build: npm install && npm run build
   Start: npm start (com NODE_ENV=production; PORT e lida automaticamente)
