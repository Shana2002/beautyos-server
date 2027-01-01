# BeautyLedger ස්ථාපනය

## Windows PowerShell

Node.js 24, pnpm 10.34.9 සහ PostgreSQL 18 අවශ්‍යයි. PostgreSQL හි btree_gist extension එකත් තිබිය යුතුයි. දැනට තිබෙන BeautyOS folder එක වෙනස් කරන්න අවශ්‍ය නැහැ.

```powershell
Set-Location C:\Users\shana\Desktop\projects\beautyos-server
if (Test-Path -LiteralPath '.local\pg18\bin\postgres.exe') {
  $env:PG_BIN = (Resolve-Path '.local\pg18\bin').Path
} else {
  $env:PG_BIN = "C:\Program Files\PostgreSQL\18\bin"
}
pnpm.cmd install --frozen-lockfile
pnpm.cmd dev
```

මේ workspace එකේ dependencies දැනටමත් තිබෙන නිසා `pnpm.cmd dev` ධාවනය කළ හැකියි. අලුත් පරිගණකයක මුල් install එකට npm registry සම්බන්ධතාව අවශ්‍යයි.

1. http://admin.localhost:5173 වෙත ගොස් Open local demo හෝ terminal එකේ පෙන්වන එක වරක් භාවිතා කළ හැකි token එකෙන් ඇතුළු වෙන්න.
2. Flash Studio සහ Neshe Beauty සඳහා ආරාධනා `.local\dev\inbox` තුළ .eml ගොනු ලෙස ලැබෙනවා. ගොනුව විවෘත කර # කොටසත් සමඟ link එක browser එකේ විවෘත කරන්න. මුරපදයක් සකසා නැවත ඇතුළු වී authenticator එකෙන් කේතය තහවුරු කරන්න.
3. තවත් සැලෝනයක් සඳහා Shops → Add shop තෝරන්න. නම, subdomain එක සහ හිමිකරුගේ email එක පුරවන්න. Create new on this server → Review setup → Confirm and queue තෝරන්න. Setup queue නැවත refresh කර View shop විවෘත කරන්න. QR එකෙන් සැලෝනය තෝරන්න පුළුවන්. වැඩ කිරීමට වෙනම සේවක ගිණුමක් අවශ්‍යයි.
4. Employees වෙතින් සේවකයාට ආරාධනා කරන්න. Catalog එකේ භාණ්ඩ සඳහා ආරම්භක තොගය ඇතුළත් කර විකිණීමට සක්‍රිය කරන්න. මුදල් ලාච්චුව විවෘත කර පසුව බිල්පත සාදන්න.
5. Android දුරකථනය USB හරහා සම්බන්ධ කර වෙනත් PowerShell කවුළුවක `adb reverse tcp:5173 tcp:5173`, `adb reverse tcp:8081 tcp:8081` සහ `pnpm.cmd staff --localhost` ධාවනය කරන්න. පැරණි app එකේ sync නොවූ වැඩ ඉවත් කරන්න එපා.

## Ubuntu 24.04 LTS

[පියවර 10කින් BeautyLedger සේවාදායකයේ පිහිටුවන මාර්ගෝපදේශය](deployment-steps.md) අනුව මුලින් staging සේවාදායකය සකසන්න. සැලෝන් දෙකට වෙනම දත්ත සමුදා තිබෙන බවත් උපස්ථයකින් දත්ත නැවත ලබාගත හැකි බවත් පරීක්ෂා කරන්න. පසුව GitHub හරහා තුන්වැනි සැලෝනයටත් යාවත්කාලීන ලැබෙන බව තහවුරු කරන්න.

අලුත් repository එක පමණක් වෙනම directory එකකට ගන්න. Docker Engine, Compose v2 හෝ ඊට පසු අනුවාදයක්, Node 24, pnpm 10.34.9 සහ Git ස්ථාපනය කරන්න. පහත උදාහරණය staging සඳහායි.

```sh
cd /srv/beautyos
pnpm install --prod --frozen-lockfile --ignore-scripts --filter beautyos-server
cp .env.example .env
chmod 600 .env
node tools/keys.mjs
chmod 700 .local/keys
```

.env ගොනුවේ අලුත් domain එක සහ environment එක සකසන්න. අලුත් wildcard TLS සහතිකය සහ private key එක `.local/certs` තුළ තබන්න. SMTP පරිශීලකයා, ලිපිනය සහ සේවාදායකය සකසා රහස් අගය `.local/keys/smtp` තුළ තබන්න. Firewall එකෙන් PostgreSQL ප්‍රසිද්ධ කරන්න එපා.

```sh
pnpm deploy:check staging bootstrap
docker compose --env-file .env -f infra/compose.yaml config --quiet
docker build -f infra/Dockerfile --build-arg BOS_ENV=staging -t beautyos-server:local .
bash infra/start.sh
```

`bootstrap` පියවර මුල් ස්ථාපනයට පමණයි. දැනටමත් ක්‍රියාත්මක සේවාදායකයක යාවත්කාලීනයකට පෙර `pnpm deploy:check staging release` භාවිතා කරන්න. Production සඳහා වෙනම සේවාදායකයේ `staging` වෙනුවට `production` යොදන්න.

GitHub සඳහා staging සහ production වෙනම Environments දෙකක් සාදන්න. අලුත් repository එකේ BEAUTYOS_REPOSITORY සහ server එකේ BOS_REPOSITORY එකම අගයට සකසන්න. අලුත් GitHub repository එකේ අංකය server එකේ BOS_REPOSITORY_ID ලෙසත් සකසන්න. BEAUTYOS_RELEASE_BRANCH අගය main විය යුතුයි. මුලින් BEAUTYOS_AUTO_DEPLOY අගය off ලෙස තබන්න. [Deployment උපදෙස්](deployment.md) අනුව staging push එක තහවුරු කළ පසු පමණක් enabled කරන්න. Production දත්ත ඇතුළත් කිරීමට පෙර උපස්ථයක් නැවත යථා තත්ත්වයට පත් කර පරීක්ෂා කරන්න.

දින අවසානයේ සෑම දුරකථනයකම Sync status පරීක්ෂා කරන්න. Pending ගනුදෙනු තිබෙන විට දත්ත මකා දැමීම හෝ පැරණි app එක ඉවත් කිරීම නොකරන්න. යාවත්කාලීනයක් අසාර්ථක නම් Database migrations පිටුවේ අදාළ shop එක සහ commit එක පරීක්ෂා කර, හේතුව නිවැරදි කළ පසු එම නිකුතුව නැවත ධාවනය කරන්න.
