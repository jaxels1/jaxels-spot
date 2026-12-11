// The Spot's screens in the home's language (settings `language`, the language jaxels hears and answers in).
// Each English text the screens show has its translation here; localize() swaps them in the page as they appear and
// back when the language is English again. Names (songs, artists, rooms, devices, events, places) are never touched.
// Dates and times follow the same language (locale()).

/** The screen languages, by base code, with the locale used for dates and times. */
export const SCREEN_LANGUAGES = {
  en: { name: 'English', locale: 'en-US' }, es: { name: 'Español', locale: 'es-ES' }, fr: { name: 'Français', locale: 'fr-FR' },
  de: { name: 'Deutsch', locale: 'de-DE' }, it: { name: 'Italiano', locale: 'it-IT' }, pt: { name: 'Português', locale: 'pt-BR' },
  nl: { name: 'Nederlands', locale: 'nl-NL' }, pl: { name: 'Polski', locale: 'pl-PL' }, sv: { name: 'Svenska', locale: 'sv-SE' },
  da: { name: 'Dansk', locale: 'da-DK' }, ja: { name: '日本語', locale: 'ja-JP' }, zh: { name: '中文', locale: 'zh-CN' },
};
const ORDER = ['es', 'fr', 'de', 'it', 'pt', 'nl', 'pl', 'sv', 'da', 'ja', 'zh'];

// English → the 11 other languages, in ORDER, separated by |.
const WORDS = {
  'Alarms': 'Alarmas|Alarmes|Wecker|Sveglie|Alarmes|Wekkers|Alarmy|Larm|Alarmer|アラーム|闹钟',
  'No alarms': 'Sin alarmas|Aucune alarme|Keine Wecker|Nessuna sveglia|Nenhum alarme|Geen wekkers|Brak alarmów|Inga larm|Ingen alarmer|アラームなし|没有闹钟',
  'New alarm': 'Nueva alarma|Nouvelle alarme|Neuer Wecker|Nuova sveglia|Novo alarme|Nieuwe wekker|Nowy alarm|Nytt larm|Ny alarm|新しいアラーム|新闹钟',
  'Turned off': 'Desactivada|Désactivée|Ausgeschaltet|Disattivata|Desligado|Uitgeschakeld|Wyłączony|Avstängt|Slået fra|オフ|已关闭',
  'Alarm on': 'Alarma activada|Alarme activée|Wecker an|Sveglia attiva|Alarme ligado|Wekker aan|Alarm włączony|Larm på|Alarm til|アラームオン|闹钟开启',
  'Today': 'Hoy|Aujourd’hui|Heute|Oggi|Hoje|Vandaag|Dzisiaj|I dag|I dag|今日|今天',
  'Every day': 'Todos los días|Tous les jours|Jeden Tag|Ogni giorno|Todos os dias|Elke dag|Codziennie|Varje dag|Hver dag|毎日|每天',
  'Weekdays': 'Entre semana|En semaine|Werktags|Giorni feriali|Dias úteis|Werkdagen|Dni robocze|Vardagar|Hverdage|平日|工作日',
  'Weekends': 'Fines de semana|Le week-end|Am Wochenende|Fine settimana|Fins de semana|In het weekend|Weekendy|Helger|Weekender|週末|周末',
  'Delete': 'Eliminar|Supprimer|Löschen|Elimina|Excluir|Verwijderen|Usuń|Ta bort|Slet|削除|删除',
  'Skip next': 'Saltar la próxima|Sauter la prochaine|Nächsten auslassen|Salta la prossima|Pular a próxima|Volgende overslaan|Pomiń następny|Hoppa över nästa|Spring næste over|次回をスキップ|跳过下一次',
  'Save': 'Guardar|Enregistrer|Speichern|Salva|Salvar|Opslaan|Zapisz|Spara|Gem|保存|保存',
  'Repeats on the lit days': 'Se repite los días marcados|Se répète les jours marqués|Wiederholt sich an den markierten Tagen|Si ripete nei giorni segnati|Repete nos dias marcados|Herhaalt op de gemarkeerde dagen|Powtarza się w zaznaczone dni|Upprepas på markerade dagar|Gentages på de markerede dage|選んだ曜日に繰り返します|在选中的日期重复',
  'Rings once · tap days to repeat': 'Suena una vez · toca días para repetir|Sonne une fois · touchez des jours pour répéter|Klingelt einmal · Tage antippen zum Wiederholen|Suona una volta · tocca i giorni per ripetere|Toca uma vez · toque nos dias para repetir|Gaat één keer af · tik op dagen om te herhalen|Dzwoni raz · dotknij dni, aby powtarzać|Ringer en gång · tryck på dagar för att upprepa|Ringer én gang · tryk på dage for at gentage|1回だけ鳴ります · 曜日をタップで繰り返し|响一次 · 点选日期以重复',
  'Later hour': 'Una hora más tarde|Une heure plus tard|Eine Stunde später|Un’ora dopo|Uma hora depois|Uur later|Godzinę później|En timme senare|En time senere|1時間後|晚一小时',
  'Earlier hour': 'Una hora antes|Une heure plus tôt|Eine Stunde früher|Un’ora prima|Uma hora antes|Uur eerder|Godzinę wcześniej|En timme tidigare|En time tidligere|1時間前|早一小时',
  '5 minutes later': '5 minutos más tarde|5 minutes plus tard|5 Minuten später|5 minuti dopo|5 minutos depois|5 minuten later|5 minut później|5 minuter senare|5 minutter senere|5分後|晚5分钟',
  '5 minutes earlier': '5 minutos antes|5 minutes plus tôt|5 Minuten früher|5 minuti prima|5 minutos antes|5 minuten eerder|5 minut wcześniej|5 minuter tidigare|5 minutter tidligere|5分前|早5分钟',
  'Decrease volume': 'Bajar volumen|Baisser le volume|Leiser|Abbassa il volume|Diminuir volume|Zachter|Ciszej|Sänk volymen|Skru ned|音量を下げる|降低音量',
  'Increase volume': 'Subir volumen|Augmenter le volume|Lauter|Alza il volume|Aumentar volume|Harder|Głośniej|Höj volymen|Skru op|音量を上げる|提高音量',
  'Mute microphone': 'Silenciar micrófono|Couper le micro|Mikrofon stummschalten|Disattiva microfono|Silenciar microfone|Microfoon dempen|Wycisz mikrofon|Stäng av mikrofonen|Slå mikrofonen fra|マイクをミュート|麦克风静音',
  'Push to talk': 'Pulsa para hablar|Appuyer pour parler|Zum Sprechen drücken|Premi per parlare|Aperte para falar|Druk om te praten|Naciśnij, aby mówić|Tryck för att prata|Tryk for at tale|押して話す|按下说话',
  'Finish speaking': 'Terminar de hablar|Terminer|Fertig gesprochen|Ho finito|Terminar de falar|Klaar met praten|Zakończ mówienie|Klar|Færdig|話し終える|说完了',
  'Animated eyes. Drag downward for quick settings.': 'Ojos animados. Desliza hacia abajo para los ajustes rápidos.|Yeux animés. Glissez vers le bas pour les réglages rapides.|Animierte Augen. Nach unten ziehen für Schnelleinstellungen.|Occhi animati. Trascina verso il basso per le impostazioni rapide.|Olhos animados. Arraste para baixo para as configurações rápidas.|Geanimeerde ogen. Veeg omlaag voor snelle instellingen.|Animowane oczy. Przeciągnij w dół, aby otworzyć szybkie ustawienia.|Animerade ögon. Dra nedåt för snabbinställningar.|Animerede øjne. Træk nedad for hurtige indstillinger.|アニメーションの目。下にドラッグでクイック設定。|动画眼睛。向下拖动打开快捷设置。',
  'Now playing': 'Reproduciendo|En cours de lecture|Wird gespielt|In riproduzione|Tocando agora|Nu aan het spelen|Teraz odtwarzane|Spelas nu|Afspilles nu|再生中|正在播放',
  Lyrics: 'Letra|Paroles|Songtext|Testo|Letra|Songtekst|Tekst|Låttext|Sangtekst|歌詞|歌词',
  'Previous song': 'Canción anterior|Titre précédent|Vorheriger Titel|Brano precedente|Música anterior|Vorig nummer|Poprzedni utwór|Föregående låt|Forrige sang|前の曲|上一首',
  Pause: 'Pausa|Pause|Pause|Pausa|Pausar|Pauze|Pauza|Paus|Pause|一時停止|暂停',
  Play: 'Reproducir|Lecture|Abspielen|Riproduci|Tocar|Afspelen|Odtwórz|Spela|Afspil|再生|播放',
  'Next song': 'Canción siguiente|Titre suivant|Nächster Titel|Brano successivo|Próxima música|Volgend nummer|Następny utwór|Nästa låt|Næste sang|次の曲|下一首',
  'Listening from a phone': 'Escuchando desde un teléfono|Écoute depuis un téléphone|Ein Telefon hört zu|In ascolto da un telefono|Ouvindo pelo celular|Een telefoon luistert mee|Słucha telefon|En telefon lyssnar|En telefon lytter med|スマホで聴いています|手机正在收听',
  Glance: 'Vistazo|Aperçu|Überblick|Colpo d’occhio|Visão rápida|Overzicht|Podgląd|Översikt|Overblik|ひと目で|一览',
  Alarm: 'Alarma|Alarme|Wecker|Sveglia|Alarme|Wekker|Alarm|Larm|Alarm|アラーム|闹钟',
  Snooze: 'Posponer|Répéter|Schlummern|Posticipa|Soneca|Snooze|Drzemka|Snooza|Udsæt|スヌーズ|稍后提醒',
  Stop: 'Detener|Arrêter|Stopp|Ferma|Parar|Stop|Zatrzymaj|Stopp|Stop|停止|停止',
  Timer: 'Temporizador|Minuteur|Timer|Timer|Timer|Timer|Minutnik|Timer|Timer|タイマー|计时器',
  'Quick settings': 'Ajustes rápidos|Réglages rapides|Schnelleinstellungen|Impostazioni rapide|Configurações rápidas|Snelle instellingen|Szybkie ustawienia|Snabbinställningar|Hurtige indstillinger|クイック設定|快捷设置',
  Connections: 'Conexiones|Connexions|Verbindungen|Connessioni|Conexões|Verbindingen|Połączenia|Anslutningar|Forbindelser|接続|连接',
  'Wi-Fi and connections': 'Wi-Fi y conexiones|Wi-Fi et connexions|WLAN und Verbindungen|Wi-Fi e connessioni|Wi-Fi e conexões|Wifi en verbindingen|Wi-Fi i połączenia|Wi-Fi och anslutningar|Wi-Fi og forbindelser|Wi-Fiと接続|Wi-Fi 和连接',
  'Camera privacy': 'Privacidad de la cámara|Confidentialité de la caméra|Kamera-Privatsphäre|Privacy della fotocamera|Privacidade da câmera|Cameraprivacy|Prywatność kamery|Kamerasekretess|Kamerabeskyttelse|カメラのプライバシー|摄像头隐私',
  'Night mode': 'Modo noche|Mode nuit|Nachtmodus|Modalità notte|Modo noturno|Nachtmodus|Tryb nocny|Nattläge|Nattilstand|ナイトモード|夜间模式',
  Brightness: 'Brillo|Luminosité|Helligkeit|Luminosità|Brilho|Helderheid|Jasność|Ljusstyrka|Lysstyrke|明るさ|亮度',
  Volume: 'Volumen|Volume|Lautstärke|Volume|Volume|Volume|Głośność|Volym|Lydstyrke|音量|音量',
  Settings: 'Ajustes|Réglages|Einstellungen|Impostazioni|Configurações|Instellingen|Ustawienia|Inställningar|Indstillinger|設定|设置',
  'Replay boot': 'Repetir arranque|Rejouer le démarrage|Start wiederholen|Ripeti avvio|Repetir inicialização|Opstart herhalen|Powtórz uruchamianie|Spela upp start igen|Afspil opstart igen|起動を再生|重放启动',
  Reboot: 'Reiniciar|Redémarrer|Neustart|Riavvia|Reiniciar|Herstarten|Uruchom ponownie|Starta om|Genstart|再起動|重启',
  Power: 'Encendido|Alimentation|Ein/Aus|Accensione|Energia|Aan/uit|Zasilanie|Ström|Tænd/sluk|電源|电源',
  'Assistant: the cloud or the home server': 'Asistente: la nube o el servidor de casa|Assistant : le cloud ou le serveur de la maison|Assistent: die Cloud oder der Heimserver|Assistente: il cloud o il server di casa|Assistente: a nuvem ou o servidor de casa|Assistent: de cloud of de thuisserver|Asystent: chmura lub serwer domowy|Assistent: molnet eller hemservern|Assistent: skyen eller hjemmeserveren|アシスタント: クラウドまたはホームサーバー|助手：云端或家庭服务器',
  'Cloud: the cloud answers. Local: the home server answers, and nothing goes to the cloud.': 'Nube: responde la nube. Local: responde el servidor de casa y nada va a la nube.|Cloud : le cloud répond. Local : le serveur de la maison répond, et rien ne part dans le cloud.|Cloud: Die Cloud antwortet. Lokal: Der Heimserver antwortet, nichts geht in die Cloud.|Cloud: risponde il cloud. Locale: risponde il server di casa e nulla va nel cloud.|Nuvem: a nuvem responde. Local: o servidor de casa responde e nada vai para a nuvem.|Cloud: de cloud antwoordt. Lokaal: de thuisserver antwoordt en niets gaat naar de cloud.|Chmura: odpowiada chmura. Lokalnie: odpowiada serwer domowy i nic nie trafia do chmury.|Moln: molnet svarar. Lokalt: hemservern svarar och inget skickas till molnet.|Sky: skyen svarer. Lokal: hjemmeserveren svarer, og intet sendes til skyen.|クラウド: クラウドが答えます。ローカル: ホームサーバーが答え、クラウドには何も送りません。|云端：由云端回答。本地：由家庭服务器回答，不向云端发送任何内容。',
  Cloud: 'Nube|Cloud|Cloud|Cloud|Nuvem|Cloud|Chmura|Moln|Sky|クラウド|云端',
  Local: 'Local|Local|Lokal|Locale|Local|Lokaal|Lokalnie|Lokalt|Lokal|ローカル|本地',
  'Close quick settings': 'Cerrar ajustes rápidos|Fermer les réglages rapides|Schnelleinstellungen schließen|Chiudi impostazioni rapide|Fechar configurações rápidas|Snelle instellingen sluiten|Zamknij szybkie ustawienia|Stäng snabbinställningar|Luk hurtige indstillinger|クイック設定を閉じる|关闭快捷设置',
  'Sleep screen': 'Apagar pantalla|Mettre l’écran en veille|Bildschirm aus|Spegni lo schermo|Desligar tela|Scherm uit|Uśpij ekran|Släck skärmen|Sluk skærmen|画面をスリープ|屏幕休眠',
  Restart: 'Reiniciar|Redémarrer|Neu starten|Riavvia|Reiniciar|Opnieuw starten|Uruchom ponownie|Starta om|Genstart|再起動|重新启动',
  'Check for updates': 'Buscar actualizaciones|Rechercher des mises à jour|Nach Updates suchen|Cerca aggiornamenti|Procurar atualizações|Zoeken naar updates|Sprawdź aktualizacje|Sök efter uppdateringar|Søg efter opdateringer|アップデートを確認|检查更新',
  'Power off': 'Apagar|Éteindre|Ausschalten|Spegni|Desligar|Uitschakelen|Wyłącz|Stäng av|Sluk|電源を切る|关机',
  'Close power menu': 'Cerrar menú de encendido|Fermer le menu d’alimentation|Ein/Aus-Menü schließen|Chiudi menu di accensione|Fechar menu de energia|Aan/uit-menu sluiten|Zamknij menu zasilania|Stäng strömmenyn|Luk tænd/sluk-menuen|電源メニューを閉じる|关闭电源菜单',
  Ready: 'Listo|Prêt|Bereit|Pronto|Pronto|Klaar|Gotowy|Redo|Klar|準備完了|就绪',
  Listening: 'Escuchando|J’écoute|Hört zu|In ascolto|Ouvindo|Luistert|Słucham|Lyssnar|Lytter|聞いています|正在聆听',
  Speaking: 'Hablando|Je parle|Spricht|Sto parlando|Falando|Spreekt|Mówię|Pratar|Taler|話しています|正在说话',
  Thinking: 'Pensando|Je réfléchis|Denkt nach|Sto pensando|Pensando|Denkt na|Myślę|Tänker|Tænker|考えています|正在思考',
  'Browsing the web': 'Buscando en la web|Recherche sur le web|Sucht im Web|Cerco sul web|Pesquisando na web|Zoekt op het web|Przeglądam sieć|Söker på webben|Søger på nettet|ウェブを検索中|正在浏览网页',
  'Microphone muted': 'Micrófono silenciado|Micro coupé|Mikrofon stumm|Microfono disattivato|Microfone silenciado|Microfoon gedempt|Mikrofon wyciszony|Mikrofonen avstängd|Mikrofonen er slået fra|マイクはミュート中|麦克风已静音',
  'Timer running': 'Temporizador en marcha|Minuteur en cours|Timer läuft|Timer in corso|Timer rodando|Timer loopt|Minutnik odlicza|Timern går|Timeren kører|タイマー作動中|计时器运行中',
  'Searching Google': 'Buscando en Google|Recherche Google|Sucht bei Google|Cerco su Google|Pesquisando no Google|Zoekt op Google|Szukam w Google|Söker på Google|Søger på Google|Googleで検索中|正在搜索 Google',
  Replying: 'Respondiendo|Je réponds|Antwortet|Rispondo|Respondendo|Antwoordt|Odpowiadam|Svarar|Svarer|返答中|正在回复',
  'Offline wake enabled': 'Activación sin conexión activa|Réveil hors ligne activé|Offline-Aktivierung an|Attivazione offline attiva|Ativação offline ligada|Offline wekken aan|Wybudzanie offline włączone|Offlineväckning på|Offline-vækning slået til|オフライン起動オン|离线唤醒已开启',
  'Local server online': 'Servidor local conectado|Serveur local en ligne|Lokaler Server online|Server locale online|Servidor local online|Lokale server online|Serwer lokalny online|Lokal server online|Lokal server online|ローカルサーバー接続中|本地服务器在线',
  Reconnecting: 'Reconectando|Reconnexion|Verbindet neu|Riconnessione|Reconectando|Opnieuw verbinden|Ponowne łączenie|Ansluter igen|Genopretter forbindelse|再接続中|正在重新连接',
  'Checking…': 'Comprobando…|Vérification…|Wird geprüft…|Controllo…|Verificando…|Controleren…|Sprawdzanie…|Kontrollerar…|Kontrollerer…|確認中…|正在检查…',
  'Up to date': 'Actualizado|À jour|Aktuell|Aggiornato|Atualizado|Up-to-date|Aktualne|Uppdaterad|Opdateret|最新です|已是最新',
  'Update failed': 'Error al actualizar|Échec de la mise à jour|Update fehlgeschlagen|Aggiornamento non riuscito|Falha na atualização|Update mislukt|Aktualizacja nieudana|Uppdateringen misslyckades|Opdateringen mislykkedes|アップデート失敗|更新失败',
  'Installing…': 'Instalando…|Installation…|Wird installiert…|Installazione…|Instalando…|Installeren…|Instalowanie…|Installerar…|Installerer…|インストール中…|正在安装…',
  'No answer · try later': 'Sin respuesta · inténtalo más tarde|Pas de réponse · réessayez plus tard|Keine Antwort · später erneut|Nessuna risposta · riprova più tardi|Sem resposta · tente mais tarde|Geen antwoord · probeer later|Brak odpowiedzi · spróbuj później|Inget svar · försök senare|Intet svar · prøv senere|応答なし · 後でもう一度|无响应 · 请稍后再试',
  Weather: 'Tiempo|Météo|Wetter|Meteo|Clima|Weer|Pogoda|Väder|Vejret|天気|天气',
  'Rain map': 'Mapa de lluvia|Carte de pluie|Regenkarte|Mappa della pioggia|Mapa de chuva|Regenkaart|Mapa opadów|Regnkarta|Regnkort|雨雲マップ|降雨地图',
  Calendar: 'Calendario|Agenda|Kalender|Calendario|Calendário|Agenda|Kalendarz|Kalender|Kalender|カレンダー|日历',
  Home: 'Casa|Maison|Zuhause|Casa|Casa|Thuis|Dom|Hemma|Hjem|ホーム|家居',
  'All day': 'Todo el día|Toute la journée|Ganztägig|Tutto il giorno|Dia todo|Hele dag|Cały dzień|Heldag|Hele dagen|終日|全天',
  Now: 'Ahora|Maintenant|Jetzt|Ora|Agora|Nu|Teraz|Nu|Nu|今|现在',
  now: 'ahora|maint.|jetzt|ora|agora|nu|teraz|nu|nu|今|现在',
  Other: 'Otros|Autres|Sonstige|Altro|Outros|Overig|Inne|Övrigt|Andet|その他|其他',
  'No calendars in Home Assistant yet': 'Aún no hay calendarios en Home Assistant|Pas encore de calendrier dans Home Assistant|Noch keine Kalender in Home Assistant|Ancora nessun calendario in Home Assistant|Ainda não há calendários no Home Assistant|Nog geen agenda’s in Home Assistant|Brak jeszcze kalendarzy w Home Assistant|Inga kalendrar i Home Assistant än|Ingen kalendere i Home Assistant endnu|Home Assistantにまだカレンダーがありません|Home Assistant 中还没有日历',
  'Nothing on today or tomorrow': 'Nada hoy ni mañana|Rien aujourd’hui ni demain|Heute und morgen nichts|Niente oggi né domani|Nada hoje nem amanhã|Niets vandaag of morgen|Nic dziś ani jutro|Inget i dag eller i morgon|Intet i dag eller i morgen|今日も明日も予定なし|今天和明天都没有安排',
  'No lights or switches in Home Assistant yet': 'Aún no hay luces ni interruptores en Home Assistant|Pas encore de lumières ni d’interrupteurs dans Home Assistant|Noch keine Lichter oder Schalter in Home Assistant|Ancora nessuna luce o interruttore in Home Assistant|Ainda não há luzes nem interruptores no Home Assistant|Nog geen lampen of schakelaars in Home Assistant|Brak jeszcze świateł i przełączników w Home Assistant|Inga lampor eller brytare i Home Assistant än|Ingen lys eller kontakter i Home Assistant endnu|Home Assistantにまだ照明やスイッチがありません|Home Assistant 中还没有灯或开关',
  scene: 'escena|scène|Szene|scena|cena|scène|scena|scen|scene|シーン|场景',
  on: 'encendido|allumé|an|acceso|ligado|aan|wł.|på|tændt|オン|开',
  off: 'apagado|éteint|aus|spento|desligado|uit|wył.|av|slukket|オフ|关',
  locked: 'cerrado|verrouillé|verriegelt|bloccato|trancado|vergrendeld|zamknięty|låst|låst|施錠|已锁',
  unlocked: 'abierto|déverrouillé|entriegelt|sbloccato|destrancado|ontgrendeld|otwarty|olåst|ulåst|解錠|未锁',
  unavailable: 'no disponible|indisponible|nicht verfügbar|non disponibile|indisponível|niet beschikbaar|niedostępny|otillgänglig|utilgængelig|利用不可|不可用',
  Clear: 'Despejado|Dégagé|Klar|Sereno|Céu limpo|Helder|Bezchmurnie|Klart|Klart|晴れ|晴',
  'Partly cloudy': 'Parcialmente nublado|Partiellement nuageux|Teilweise bewölkt|Parzialmente nuvoloso|Parcialmente nublado|Half bewolkt|Częściowe zachmurzenie|Växlande molnighet|Delvis skyet|晴れ時々曇り|多云间晴',
  Cloudy: 'Nublado|Nuageux|Bewölkt|Nuvoloso|Nublado|Bewolkt|Pochmurno|Mulet|Overskyet|曇り|多云',
  Fog: 'Niebla|Brouillard|Nebel|Nebbia|Neblina|Mist|Mgła|Dimma|Tåge|霧|雾',
  Drizzle: 'Llovizna|Bruine|Nieselregen|Pioggerella|Garoa|Motregen|Mżawka|Duggregn|Støvregn|霧雨|毛毛雨',
  Rain: 'Lluvia|Pluie|Regen|Pioggia|Chuva|Regen|Deszcz|Regn|Regn|雨|雨',
  'Heavy rain': 'Lluvia fuerte|Forte pluie|Starkregen|Pioggia forte|Chuva forte|Zware regen|Ulewa|Kraftigt regn|Kraftig regn|大雨|大雨',
  Snow: 'Nieve|Neige|Schnee|Neve|Neve|Sneeuw|Śnieg|Snö|Sne|雪|雪',
  Thunderstorms: 'Tormentas|Orages|Gewitter|Temporali|Tempestades|Onweer|Burze|Åska|Tordenvejr|雷雨|雷暴',
  'On this day': 'Un día como hoy|Ce jour-là|An diesem Tag|Accadde oggi|Neste dia|Op deze dag|Tego dnia|Den här dagen|På denne dag|今日の思い出|那年今日',
  'Hide this photo': 'Ocultar esta foto|Masquer cette photo|Dieses Foto ausblenden|Nascondi questa foto|Ocultar esta foto|Deze foto verbergen|Ukryj to zdjęcie|Dölj det här fotot|Skjul dette foto|この写真を非表示|隐藏这张照片',
  'Hide this folder': 'Ocultar esta carpeta|Masquer ce dossier|Diesen Ordner ausblenden|Nascondi questa cartella|Ocultar esta pasta|Deze map verbergen|Ukryj ten folder|Dölj den här mappen|Skjul denne mappe|このフォルダを非表示|隐藏这个文件夹',
  'Dry for the next 12 hours': 'Sin lluvia las próximas 12 horas|Pas de pluie dans les 12 prochaines heures|Trocken in den nächsten 12 Stunden|Niente pioggia nelle prossime 12 ore|Sem chuva nas próximas 12 horas|Droog de komende 12 uur|Bez deszczu przez najbliższe 12 godzin|Uppehåll de närmaste 12 timmarna|Tørvejr de næste 12 timer|この先12時間は雨なし|未来12小时无雨',
  'Rain for the next 12 hours': 'Lluvia las próximas 12 horas|Pluie pendant les 12 prochaines heures|Regen in den nächsten 12 Stunden|Pioggia nelle prossime 12 ore|Chuva nas próximas 12 horas|Regen de komende 12 uur|Deszcz przez najbliższe 12 godzin|Regn de närmaste 12 timmarna|Regn de næste 12 timer|この先12時間は雨|未来12小时有雨',
  'Snow for the next 12 hours': 'Nieve las próximas 12 horas|Neige pendant les 12 prochaines heures|Schnee in den nächsten 12 Stunden|Neve nelle prossime 12 ore|Neve nas próximas 12 horas|Sneeuw de komende 12 uur|Śnieg przez najbliższe 12 godzin|Snö de närmaste 12 timmarna|Sne de næste 12 timer|この先12時間は雪|未来12小时有雪',
  'Add a calendar link or connect Home Assistant in Settings to see your calendar here.': 'Añade un enlace de calendario o conecta Home Assistant en Ajustes para ver aquí tu calendario.|Ajoutez un lien d’agenda ou connectez Home Assistant dans Réglages pour voir votre agenda ici.|Füge in den Einstellungen einen Kalenderlink hinzu oder verbinde Home Assistant, um hier deinen Kalender zu sehen.|Aggiungi un link di calendario o collega Home Assistant nelle Impostazioni per vedere qui il tuo calendario.|Adicione um link de agenda ou conecte o Home Assistant nas Configurações para ver sua agenda aqui.|Voeg een agendalink toe of koppel Home Assistant in Instellingen om hier je agenda te zien.|Dodaj link do kalendarza lub połącz Home Assistant w Ustawieniach, aby zobaczyć tu kalendarz.|Lägg till en kalenderlänk eller anslut Home Assistant i Inställningar för att se din kalender här.|Tilføj et kalenderlink eller forbind Home Assistant i Indstillinger for at se din kalender her.|設定でカレンダーのリンクを追加するかHome Assistantに接続すると、ここにカレンダーが表示されます。|在设置中添加日历链接或连接 Home Assistant，即可在这里查看日历。',
  Tomorrow: 'Mañana|Demain|Morgen|Domani|Amanhã|Morgen|Jutro|I morgon|I morgen|明日|明天',
  'Next 7 days': 'Próximos 7 días|7 prochains jours|Nächste 7 Tage|Prossimi 7 giorni|Próximos 7 dias|Komende 7 dagen|Najbliższe 7 dni|Kommande 7 dagar|Næste 7 dage|今後7日間|未来 7 天',
  'Nothing in the next 7 days': 'Nada en los próximos 7 días|Rien dans les 7 prochains jours|Nichts in den nächsten 7 Tagen|Niente nei prossimi 7 giorni|Nada nos próximos 7 dias|Niets in de komende 7 dagen|Nic w najbliższych 7 dniach|Inget de kommande 7 dagarna|Intet de næste 7 dage|今後7日間は予定なし|未来 7 天没有安排',
  'Connect Home Assistant in Settings to see your home here.': 'Conecta Home Assistant en Ajustes para ver aquí tu casa.|Connectez Home Assistant dans Réglages pour voir votre maison ici.|Verbinde Home Assistant in den Einstellungen, um hier dein Zuhause zu sehen.|Collega Home Assistant nelle Impostazioni per vedere qui la tua casa.|Conecte o Home Assistant nas Configurações para ver sua casa aqui.|Koppel Home Assistant in Instellingen om hier je huis te zien.|Połącz Home Assistant w Ustawieniach, aby zobaczyć tu swój dom.|Anslut Home Assistant i Inställningar för att se ditt hem här.|Forbind Home Assistant i Indstillinger for at se dit hjem her.|設定でHome Assistantに接続すると、ここに家の様子が表示されます。|在设置中连接 Home Assistant，即可在这里查看家居。',
  'Home Assistant is not connected.': 'Home Assistant no está conectado.|Home Assistant n’est pas connecté.|Home Assistant ist nicht verbunden.|Home Assistant non è collegato.|O Home Assistant não está conectado.|Home Assistant is niet gekoppeld.|Home Assistant nie jest połączony.|Home Assistant är inte anslutet.|Home Assistant er ikke forbundet.|Home Assistantに接続されていません。|未连接 Home Assistant。',
  'Set your town in Settings (Weather) to see the weather here.': 'Indica tu ciudad en Ajustes (Tiempo) para ver aquí el tiempo.|Indiquez votre ville dans Réglages (Météo) pour voir la météo ici.|Gib deinen Ort in den Einstellungen (Wetter) an, um hier das Wetter zu sehen.|Imposta la tua città nelle Impostazioni (Meteo) per vedere qui il meteo.|Informe sua cidade nas Configurações (Clima) para ver o clima aqui.|Stel je woonplaats in bij Instellingen (Weer) om hier het weer te zien.|Ustaw miejscowość w Ustawieniach (Pogoda), aby zobaczyć tu pogodę.|Ange din ort i Inställningar (Väder) för att se vädret här.|Angiv din by i Indstillinger (Vejret) for at se vejret her.|設定（天気）で町を指定すると、ここに天気が表示されます。|在设置（天气）中填写城市，即可在这里查看天气。',
  'That cannot be switched from here.': 'Eso no se puede cambiar desde aquí.|Impossible de le commuter d’ici.|Das lässt sich von hier nicht schalten.|Non si può comandare da qui.|Isso não pode ser acionado daqui.|Dat kan hier niet geschakeld worden.|Tego nie da się tu przełączyć.|Det går inte att styra härifrån.|Det kan ikke styres herfra.|ここからは切り替えられません。|无法在这里切换。',
  'There are no calendars in Home Assistant yet.': 'Aún no hay calendarios en Home Assistant.|Il n’y a pas encore de calendrier dans Home Assistant.|Es gibt noch keine Kalender in Home Assistant.|Non ci sono ancora calendari in Home Assistant.|Ainda não há calendários no Home Assistant.|Er zijn nog geen agenda’s in Home Assistant.|W Home Assistant nie ma jeszcze kalendarzy.|Det finns inga kalendrar i Home Assistant än.|Der er ingen kalendere i Home Assistant endnu.|Home Assistantにはまだカレンダーがありません。|Home Assistant 中还没有日历。',
  'Your calendar is clear today and tomorrow.': 'Tu calendario está libre hoy y mañana.|Votre agenda est libre aujourd’hui et demain.|Dein Kalender ist heute und morgen frei.|Il tuo calendario è libero oggi e domani.|Sua agenda está livre hoje e amanhã.|Je agenda is vandaag en morgen leeg.|Twój kalendarz jest dziś i jutro pusty.|Din kalender är tom i dag och i morgon.|Din kalender er tom i dag og i morgen.|今日と明日は予定がありません。|你今天和明天都没有安排。',
  'Unknown song': 'Canción desconocida|Titre inconnu|Unbekannter Titel|Brano sconosciuto|Música desconhecida|Onbekend nummer|Nieznany utwór|Okänd låt|Ukendt sang|不明な曲|未知歌曲',
  'Finding the lyrics…': 'Buscando la letra…|Recherche des paroles…|Songtext wird gesucht…|Cerco il testo…|Procurando a letra…|Songtekst zoeken…|Szukam tekstu…|Söker låttexten…|Finder sangteksten…|歌詞を探しています…|正在查找歌词…',
  'No lyrics for this song.': 'No hay letra para esta canción.|Pas de paroles pour ce titre.|Kein Songtext für diesen Titel.|Nessun testo per questo brano.|Não há letra para esta música.|Geen songtekst voor dit nummer.|Brak tekstu dla tego utworu.|Ingen låttext för den här låten.|Ingen sangtekst til denne sang.|この曲の歌詞はありません。|这首歌没有歌词。',
  'The lyrics could not be loaded.': 'No se pudo cargar la letra.|Impossible de charger les paroles.|Der Songtext konnte nicht geladen werden.|Impossibile caricare il testo.|Não foi possível carregar a letra.|De songtekst kon niet worden geladen.|Nie udało się wczytać tekstu.|Låttexten kunde inte laddas.|Sangteksten kunne ikke indlæses.|歌詞を読み込めませんでした。|无法加载歌词。',
  'Connecting…': 'Conectando…|Connexion…|Verbinde…|Connessione…|Conectando…|Verbinden…|Łączenie…|Ansluter…|Forbinder…|接続中…|正在连接…',
  'Turning off…': 'Apagando…|Arrêt…|Wird beendet…|Spegnimento…|Desligando…|Uitschakelen…|Wyłączanie…|Stänger av…|Slukker…|オフにしています…|正在关闭…',
  Muted: 'Silenciado|Coupé|Stumm|Disattivato|Silenciado|Gedempt|Wyciszony|Avstängd|Slået fra|ミュート中|已静音',
  'PC microphone': 'Micrófono del PC|Micro du PC|PC-Mikrofon|Microfono del PC|Microfone do PC|Pc-microfoon|Mikrofon komputera|Datorns mikrofon|Computerens mikrofon|PCのマイク|电脑麦克风',
  'Press mute to unmute · tap to end': 'Pulsa silenciar para activar · toca para terminar|Appuyez sur muet pour réactiver · touchez pour finir|Stummtaste zum Einschalten · tippen zum Beenden|Premi muto per riattivare · tocca per terminare|Aperte silenciar para reativar · toque para encerrar|Druk op dempen om aan te zetten · tik om te stoppen|Naciśnij wyciszenie, aby włączyć · dotknij, aby zakończyć|Tryck på ljud av för att slå på · tryck för att avsluta|Tryk på lydløs for at slå til · tryk for at afslutte|ミュートを押して解除 · タップで終了|按静音键取消静音 · 轻点结束',
  'Tap to end': 'Toca para terminar|Touchez pour finir|Tippen zum Beenden|Tocca per terminare|Toque para encerrar|Tik om te stoppen|Dotknij, aby zakończyć|Tryck för att avsluta|Tryk for at afslutte|タップで終了|轻点结束',
  'Quick Menu': 'Menú rápido|Menu rapide|Schnellmenü|Menu rapido|Menu rápido|Snelmenu|Szybkie menu|Snabbmeny|Hurtig menu|クイックメニュー|快捷菜单',
  // Calls (call.mjs).
  'Answer': 'Contestar|Répondre|Annehmen|Rispondi|Atender|Opnemen|Odbierz|Svara|Besvar|応答|接听',
  'Decline': 'Rechazar|Refuser|Ablehnen|Rifiuta|Recusar|Weigeren|Odrzuć|Avvisa|Afvis|拒否|拒绝',
  'Hang up': 'Colgar|Raccrocher|Auflegen|Riaggancia|Desligar|Ophangen|Rozłącz|Lägg på|Læg på|終了|挂断',
  'Mute': 'Silenciar|Couper le micro|Stumm|Muto|Silenciar|Dempen|Wycisz|Stäng av ljud|Slå lyd fra|ミュート|静音',
  'Unmute': 'Activar micro|Réactiver le micro|Ton an|Riattiva|Ativar som|Dempen uit|Włącz mikrofon|Slå på ljud|Slå lyd til|ミュート解除|取消静音',
  'Muted': 'Silenciado|Micro coupé|Stumm|Muto|Silenciado|Gedempt|Wyciszono|Ljud av|Lyd fra|ミュート中|已静音',
  'Calling': 'Llamando|Appel en cours|Ruft an|Chiamata in corso|Ligando|Bellen|Dzwonię|Ringer|Ringer op|発信中|正在呼叫',
  'Calling you': 'Te está llamando|Vous appelle|Ruft dich an|Ti sta chiamando|Está ligando|Belt je|Dzwoni do ciebie|Ringer dig|Ringer til dig|着信中|来电',
  'Dropping in': 'Se conecta|Se connecte|Schaltet sich zu|Si collega|Conectando|Komt binnen|Łączy się|Tittar in|Kigger ind|ドロップイン|正在接入',
  'Calling for help': "Pidiendo ayuda|Appel à l'aide|Ruft um Hilfe|Chiamata di aiuto|Pedindo ajuda|Hulp roepen|Wzywam pomoc|Ringer efter hjälp|Ringer efter hjælp|助けを呼んでいます|正在呼救",
  'Busy': 'Ocupado|Occupé|Besetzt|Occupato|Ocupado|In gesprek|Zajęte|Upptaget|Optaget|話し中|忙线',
  'No answer': 'Sin respuesta|Pas de réponse|Keine Antwort|Nessuna risposta|Sem resposta|Geen antwoord|Brak odpowiedzi|Inget svar|Intet svar|応答なし|无人接听',
  'Call ended': 'Llamada finalizada|Appel terminé|Anruf beendet|Chiamata terminata|Chamada encerrada|Gesprek beëindigd|Połączenie zakończone|Samtalet avslutat|Opkald afsluttet|通話終了|通话结束',
  'Cancel': 'Cancelar|Annuler|Abbrechen|Annulla|Cancelar|Annuleren|Anuluj|Avbryt|Annuller|キャンセル|取消',
  'Shopping list': 'Lista de la compra|Liste de courses|Einkaufsliste|Lista della spesa|Lista de compras|Boodschappenlijst|Lista zakupów|Inköpslista|Indkøbsliste|買い物リスト|购物清单',
  'To-do list': 'Lista de tareas|Liste de tâches|To-do-Liste|Lista delle cose da fare|Lista de tarefas|Takenlijst|Lista zadań|Att göra-lista|Huskeliste|やることリスト|待办清单',
  Lists: 'Listas|Listes|Listen|Liste|Listas|Lijsten|Listy|Listor|Lister|リスト|清单',
  'Nothing on this list': 'Nada en esta lista|Rien sur cette liste|Nichts auf dieser Liste|Niente in questa lista|Nada nesta lista|Niets op deze lijst|Nic na tej liście|Inget på listan|Intet på listen|このリストは空です|这个清单是空的',
  Goodnight: 'Buenas noches|Bonne nuit|Gute Nacht|Buonanotte|Boa noite|Welterusten|Dobranoc|God natt|Godnat|おやすみなさい|晚安',
};

// Texts with a part that changes ({1}, {2}…). `own` lists the parts that are themselves translated (a weather word).
const PATTERNS = [
  { match: /^(\d+) min ago$/, to: 'hace {1} min|il y a {1} min|vor {1} Min.|{1} min fa|há {1} min|{1} min geleden|{1} min temu|för {1} min sedan|for {1} min. siden|{1}分前|{1} 分钟前' },
  { match: /^(.+) timer$/, to: 'Temporizador: {1}|Minuteur : {1}|Timer: {1}|Timer: {1}|Timer: {1}|Timer: {1}|Minutnik: {1}|Timer: {1}|Timer: {1}|{1}のタイマー|{1}计时器' },
  { match: /^Up to date · (.+)$/, to: 'Actualizado · {1}|À jour · {1}|Aktuell · {1}|Aggiornato · {1}|Atualizado · {1}|Up-to-date · {1}|Aktualne · {1}|Uppdaterad · {1}|Opdateret · {1}|最新です · {1}|已是最新 · {1}' },
  { match: /^Installing (.+)…$/, to: 'Instalando {1}…|Installation de {1}…|{1} wird installiert…|Installazione di {1}…|Instalando {1}…|{1} installeren…|Instalowanie {1}…|Installerar {1}…|Installerer {1}…|{1}をインストール中…|正在安装 {1}…' },
  { match: /^I couldn't find (.+) on the map\. Check the town in Settings\.$/, to: 'No encuentro {1} en el mapa. Revisa la ciudad en Ajustes.|Je ne trouve pas {1} sur la carte. Vérifiez la ville dans Réglages.|{1} ist auf der Karte nicht zu finden. Prüfe den Ort in den Einstellungen.|Non trovo {1} sulla mappa. Controlla la città nelle Impostazioni.|Não encontrei {1} no mapa. Confira a cidade nas Configurações.|Ik kan {1} niet vinden op de kaart. Controleer de woonplaats in Instellingen.|Nie mogę znaleźć {1} na mapie. Sprawdź miejscowość w Ustawieniach.|Jag hittar inte {1} på kartan. Kontrollera orten i Inställningar.|Jeg kan ikke finde {1} på kortet. Tjek byen i Indstillinger.|地図で{1}が見つかりません。設定で町を確認してください。|在地图上找不到{1}。请在设置中检查城市。' },
  { match: /^Nothing else today\. Tomorrow starts with (.+)\.$/, to: 'Nada más hoy. Mañana empieza con {1}.|Rien d’autre aujourd’hui. Demain commence par {1}.|Heute nichts mehr. Morgen beginnt mit {1}.|Nient’altro oggi. Domani si comincia con {1}.|Mais nada hoje. Amanhã começa com {1}.|Verder niets vandaag. Morgen begint met {1}.|Dziś nic więcej. Jutro zaczyna się od: {1}.|Inget mer i dag. I morgon börjar med {1}.|Ikke mere i dag. I morgen starter med {1}.|今日はもう予定なし。明日は{1}から。|今天没有别的安排了。明天从{1}开始。' },
  { match: /^(.+) · H (\S+) L (\S+)$/, own: [1], to: '{1} · Máx {2} Mín {3}|{1} · Max {2} Min {3}|{1} · H {2} T {3}|{1} · Max {2} Min {3}|{1} · Máx {2} Mín {3}|{1} · Max {2} Min {3}|{1} · Maks. {2} Min. {3}|{1} · Max {2} Min {3}|{1} · Maks {2} Min {3}|{1} · 最高 {2} 最低 {3}|{1} · 最高 {2} 最低 {3}' },
  { match: /^Rain from (.+)$/, to: 'Lluvia a partir de las {1}|Pluie à partir de {1}|Regen ab {1}|Pioggia dalle {1}|Chuva a partir das {1}|Regen vanaf {1}|Deszcz od {1}|Regn från {1}|Regn fra kl. {1}|{1}から雨|{1}起有雨' },
  { match: /^Snow from (.+)$/, to: 'Nieve a partir de las {1}|Neige à partir de {1}|Schnee ab {1}|Neve dalle {1}|Neve a partir das {1}|Sneeuw vanaf {1}|Śnieg od {1}|Snö från {1}|Sne fra kl. {1}|{1}から雪|{1}起有雪' },
  { match: /^Rain until (.+)$/, to: 'Lluvia hasta las {1}|Pluie jusqu’à {1}|Regen bis {1}|Pioggia fino alle {1}|Chuva até as {1}|Regen tot {1}|Deszcz do {1}|Regn till {1}|Regn til kl. {1}|{1}まで雨|雨持续到{1}' },
  { match: /^Snow until (.+)$/, to: 'Nieve hasta las {1}|Neige jusqu’à {1}|Schnee bis {1}|Neve fino alle {1}|Neve até as {1}|Sneeuw tot {1}|Śnieg do {1}|Snö till {1}|Sne til kl. {1}|{1}まで雪|雪持续到{1}' },
  { match: /^(.+) · Offline wake enabled$/, own: [1], to: ORDER.map((code, i) => `{1} · ${WORDS['Offline wake enabled'].split('|')[i]}`).join('|') },
  { match: /^and (\d+) more$/, to: 'y {1} más|et {1} de plus|und {1} weitere|e altri {1}|e mais {1}|en nog {1}|i {1} więcej|och {1} till|og {1} mere|ほか{1}件|还有 {1} 个' },
  { match: /^and (\d+) more in Home Assistant$/, to: 'y {1} más en Home Assistant|et {1} de plus dans Home Assistant|und {1} weitere in Home Assistant|e altri {1} in Home Assistant|e mais {1} no Home Assistant|en nog {1} in Home Assistant|i {1} więcej w Home Assistant|och {1} till i Home Assistant|og {1} mere i Home Assistant|ほか{1}件はHome Assistantで|Home Assistant 中还有 {1} 个' },
];

let current = 'en';

/** The screen language for a settings language ('pt-BR' → 'pt'); 'en' for one the screens don't have. */
export function screenLanguage(code) {
  const base = String(code || 'en').trim().toLowerCase().split(/[-_]/)[0];
  return Object.hasOwn(SCREEN_LANGUAGES, base) ? base : 'en';
}

/** The locale for dates and times on the screens. */
export function locale() { return SCREEN_LANGUAGES[current].locale; }

/** Whether an English text (not a pattern) has its translations here. */
export function known(text) { return Object.hasOwn(WORDS, text); }

/** One English text in the screen language (itself when there is no translation). */
export function tr(text, language = current) {
  const index = ORDER.indexOf(language);
  if (index < 0 || typeof text !== 'string') return text;
  const word = Object.hasOwn(WORDS, text) ? WORDS[text].split('|')[index] : null;
  if (word) return word;
  for (const pattern of PATTERNS) {
    const found = pattern.match.exec(text);
    if (!found) continue;
    return pattern.to.split('|')[index].replace(/\{(\d)\}/g, (_, n) => (pattern.own?.includes(Number(n)) ? tr(found[n], language) : found[n]));
  }
  return text;
}

// The page: English texts are kept by node, so a later change by the page (a new status) is read as the new English.
const KEEP = '[translate="no"], script, style, textarea, .player-title, .player-artist, .lyrics-track, .bubble, .g-what, .g-tile-name, .g-place, .g-area, #log, #transcript';
const ATTRIBUTES = ['aria-label', 'title', 'placeholder'];
const texts = new WeakMap(), attributes = new WeakMap();
let observer = null;

function localText(node) {
  const parent = node.parentElement;
  if (!parent || parent.closest(KEEP)) return;
  const seen = texts.get(node), data = node.data;
  const english = seen && data === seen.shown ? seen.english : data;
  const trimmed = english.trim();
  if (!trimmed || !/\p{L}/u.test(trimmed)) return;
  const shown = current === 'en' ? english : english.replace(trimmed, tr(trimmed));
  texts.set(node, { english, shown });
  if (node.data !== shown) node.data = shown;
}
function localAttributes(element) {
  if (element.closest(KEEP)) return;
  let kept = attributes.get(element);
  for (const name of ATTRIBUTES) {
    const value = element.getAttribute(name);
    if (value == null) continue;
    if (!kept) attributes.set(element, kept = {});
    const english = kept[name] && value === kept[name].shown ? kept[name].english : value;
    const shown = current === 'en' ? english : tr(english.trim());
    kept[name] = { english, shown };
    if (value !== shown) element.setAttribute(name, shown);
  }
}
function localTree(root) {
  if (root.nodeType === 3) { localText(root); return; }
  if (root.nodeType !== 1 && root.nodeType !== 11) return;
  if (root.nodeType === 1) localAttributes(root);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) node.nodeType === 3 ? localText(node) : localAttributes(node);
}

/** Shows the page in a settings language and keeps new text in it. */
export function localize(code, root = document.body) {
  const next = screenLanguage(code);
  if (next === current && observer) return current;
  current = next;
  document.documentElement.lang = SCREEN_LANGUAGES[current].locale;
  localTree(root);
  if (!observer) {
    observer = new MutationObserver((changes) => {
      for (const change of changes) {
        if (change.type === 'characterData') localText(change.target);
        else if (change.type === 'attributes') localAttributes(change.target);
        else for (const node of change.addedNodes) localTree(node);
      }
    });
    observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRIBUTES });
  }
  return current;
}
