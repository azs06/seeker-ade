/** `networkAccess` namespace dictionaries for the network access settings. */

/** Namespace owned by this plugin. */
export const NS = 'networkAccess'

/** English dictionary, the key-set source of truth. */
export const en = {
  'title': 'Network access',
  'description': 'Let your other devices open this page. A signed-in device can run commands as you.',
  'unavailable': 'This server was started with its own address. To use these settings, restart it without the --host, --public-url, and --tls options.',
  'lan.title': 'Local network',
  'lan.hint': 'For devices on the same network. The address uses HTTP, so others on the network could read your sign-in and your work. Use a network you trust.',
  'tailscale.title': 'Tailscale',
  'tailscale.hint': 'For devices in your tailnet, over HTTPS. Tailscale must be connected on this computer.',
  'launched': 'Turned on for this run by the {option} option.',
  'opening': 'Opening…',
  'enableHttps': 'Tailscale needs your permission to use HTTPS. Open this page to continue:',
  'retry': 'Try again',
  'saveFailed': 'This setting could not be changed. Try again.',
  'failure.address': 'No single private network address was found on this computer. To choose one, restart with --lan=<address>.',
  'failure.listen': 'The address could not be opened: {detail}',
  'failure.missing': 'Tailscale was not found on this computer. Install it, sign in, and try again.',
  'failure.stopped': 'Tailscale is not connected on this computer. Connect it and try again.',
  'failure.name': 'MagicDNS is off. Turn it on in the DNS page of the Tailscale admin console and try again.',
  'failure.serve': 'Tailscale could not open the address: {detail}',
  'failure.ended': 'Tailscale closed the address: {detail}',
} satisfies Record<string, string>

/** Dictionary keys. */
export type NetworkAccessKey = keyof typeof en

/** Simplified Chinese dictionary. */
export const zh = {
  'title': '网络访问',
  'description': '让你的其他设备打开此页面。已登录的设备能以你的身份运行命令。',
  'unavailable': '此服务器启动时指定了自己的地址。如需使用这些设置，请去掉 --host、--public-url 和 --tls 选项后重新启动。',
  'lan.title': '局域网',
  'lan.hint': '供同一网络中的设备使用。该地址使用 HTTP，网络中的其他人可能读取你的登录信息和工作内容。请只在可信的网络中使用。',
  'tailscale.title': 'Tailscale',
  'tailscale.hint': '供你的 tailnet 中的设备通过 HTTPS 使用。这台电脑需要已连接 Tailscale。',
  'launched': '本次运行由 {option} 选项开启。',
  'opening': '正在打开…',
  'enableHttps': 'Tailscale 需要你允许使用 HTTPS。请打开此页面继续：',
  'retry': '重试',
  'saveFailed': '无法更改此设置，请重试',
  'failure.address': '未能在这台电脑上确定唯一的私有网络地址。如需指定，请使用 --lan=<地址> 重新启动',
  'failure.listen': '无法打开该地址：{detail}',
  'failure.missing': '这台电脑上未找到 Tailscale。请安装并登录后重试',
  'failure.stopped': '这台电脑上的 Tailscale 未连接。请连接后重试',
  'failure.name': 'MagicDNS 已关闭。请在 Tailscale 管理控制台的 DNS 页面开启后重试',
  'failure.serve': 'Tailscale 无法打开该地址：{detail}',
  'failure.ended': 'Tailscale 关闭了该地址：{detail}',
} satisfies Record<NetworkAccessKey, string>

/** Japanese dictionary. */
export const ja = {
  'title': 'ネットワークアクセス',
  'description': 'ほかのデバイスからこのページを開けるようにします。サインインしたデバイスは、あなたとしてコマンドを実行できます。',
  'unavailable': 'このサーバーは独自のアドレスを指定して起動されています。この設定を使うには、--host、--public-url、--tls の各オプションを外して再起動してください。',
  'lan.title': 'ローカルネットワーク',
  'lan.hint': '同じネットワークのデバイス用です。アドレスは HTTP を使うため、ネットワーク上の他の人がサインイン情報や作業内容を読み取る可能性があります。信頼できるネットワークで使ってください。',
  'tailscale.title': 'Tailscale',
  'tailscale.hint': 'tailnet 内のデバイス用で、HTTPS を使います。このコンピューターで Tailscale が接続されている必要があります。',
  'launched': '今回の実行では {option} オプションによりオンになっています。',
  'opening': '開いています…',
  'enableHttps': 'Tailscale で HTTPS を使うには許可が必要です。続けるにはこのページを開いてください:',
  'retry': '再試行',
  'saveFailed': 'この設定を変更できませんでした。もう一度お試しください。',
  'failure.address': 'このコンピューターで使うプライベートアドレスを 1 つに決められませんでした。指定するには --lan=<アドレス> を付けて再起動してください。',
  'failure.listen': 'アドレスを開けませんでした: {detail}',
  'failure.missing': 'このコンピューターに Tailscale が見つかりません。インストールしてサインインし、もう一度お試しください。',
  'failure.stopped': 'このコンピューターの Tailscale は接続されていません。接続してからもう一度お試しください。',
  'failure.name': 'MagicDNS がオフです。Tailscale 管理コンソールの DNS ページでオンにして、もう一度お試しください。',
  'failure.serve': 'Tailscale がアドレスを開けませんでした: {detail}',
  'failure.ended': 'Tailscale がアドレスを閉じました: {detail}',
} satisfies Record<NetworkAccessKey, string>

/** Spanish dictionary. */
export const es = {
  'title': 'Acceso de red',
  'description': 'Permite que tus otros dispositivos abran esta página. Un dispositivo con la sesión iniciada puede ejecutar comandos en tu nombre.',
  'unavailable': 'Este servidor se inició con su propia dirección. Para usar estos ajustes, reinícialo sin las opciones --host, --public-url y --tls.',
  'lan.title': 'Red local',
  'lan.hint': 'Para dispositivos de la misma red. La dirección usa HTTP, así que otras personas de la red podrían leer tu inicio de sesión y tu trabajo. Usa una red de confianza.',
  'tailscale.title': 'Tailscale',
  'tailscale.hint': 'Para dispositivos de tu tailnet, por HTTPS. Tailscale debe estar conectado en este equipo.',
  'launched': 'Activado para esta ejecución por la opción {option}.',
  'opening': 'Abriendo…',
  'enableHttps': 'Tailscale necesita tu permiso para usar HTTPS. Abre esta página para continuar:',
  'retry': 'Reintentar',
  'saveFailed': 'No se pudo cambiar este ajuste. Inténtalo de nuevo.',
  'failure.address': 'No se encontró una única dirección de red privada en este equipo. Para elegir una, reinicia con --lan=<dirección>.',
  'failure.listen': 'No se pudo abrir la dirección: {detail}',
  'failure.missing': 'No se encontró Tailscale en este equipo. Instálalo, inicia sesión e inténtalo de nuevo.',
  'failure.stopped': 'Tailscale no está conectado en este equipo. Conéctalo e inténtalo de nuevo.',
  'failure.name': 'MagicDNS está desactivado. Actívalo en la página DNS de la consola de administración de Tailscale e inténtalo de nuevo.',
  'failure.serve': 'Tailscale no pudo abrir la dirección: {detail}',
  'failure.ended': 'Tailscale cerró la dirección: {detail}',
} satisfies Record<NetworkAccessKey, string>

/** French dictionary. */
export const fr = {
  'title': 'Accès réseau',
  'description': 'Permettez à vos autres appareils d’ouvrir cette page. Un appareil connecté peut exécuter des commandes en votre nom.',
  'unavailable': 'Ce serveur a été démarré avec sa propre adresse. Pour utiliser ces réglages, redémarrez-le sans les options --host, --public-url et --tls.',
  'lan.title': 'Réseau local',
  'lan.hint': 'Pour les appareils du même réseau. L’adresse utilise HTTP : d’autres personnes du réseau pourraient lire votre connexion et votre travail. Utilisez un réseau de confiance.',
  'tailscale.title': 'Tailscale',
  'tailscale.hint': 'Pour les appareils de votre tailnet, en HTTPS. Tailscale doit être connecté sur cet ordinateur.',
  'launched': 'Activé pour cette exécution par l’option {option}.',
  'opening': 'Ouverture…',
  'enableHttps': 'Tailscale a besoin de votre autorisation pour utiliser HTTPS. Ouvrez cette page pour continuer :',
  'retry': 'Réessayer',
  'saveFailed': 'Ce réglage n’a pas pu être modifié. Réessayez.',
  'failure.address': 'Aucune adresse de réseau privé unique n’a été trouvée sur cet ordinateur. Pour en choisir une, redémarrez avec --lan=<adresse>.',
  'failure.listen': 'L’adresse n’a pas pu être ouverte : {detail}',
  'failure.missing': 'Tailscale est introuvable sur cet ordinateur. Installez-le, connectez-vous, puis réessayez.',
  'failure.stopped': 'Tailscale n’est pas connecté sur cet ordinateur. Connectez-le, puis réessayez.',
  'failure.name': 'MagicDNS est désactivé. Activez-le dans la page DNS de la console d’administration Tailscale, puis réessayez.',
  'failure.serve': 'Tailscale n’a pas pu ouvrir l’adresse : {detail}',
  'failure.ended': 'Tailscale a fermé l’adresse : {detail}',
} satisfies Record<NetworkAccessKey, string>

/** German dictionary. */
export const de = {
  'title': 'Netzwerkzugriff',
  'description': 'Erlaube deinen anderen Geräten, diese Seite zu öffnen. Ein angemeldetes Gerät kann in deinem Namen Befehle ausführen.',
  'unavailable': 'Dieser Server wurde mit einer eigenen Adresse gestartet. Um diese Einstellungen zu verwenden, starte ihn ohne die Optionen --host, --public-url und --tls neu.',
  'lan.title': 'Lokales Netzwerk',
  'lan.hint': 'Für Geräte im selben Netzwerk. Die Adresse verwendet HTTP, daher könnten andere im Netzwerk deine Anmeldung und deine Arbeit mitlesen. Verwende ein Netzwerk, dem du vertraust.',
  'tailscale.title': 'Tailscale',
  'tailscale.hint': 'Für Geräte in deinem Tailnet, über HTTPS. Tailscale muss auf diesem Computer verbunden sein.',
  'launched': 'Für diesen Start durch die Option {option} eingeschaltet.',
  'opening': 'Wird geöffnet…',
  'enableHttps': 'Tailscale benötigt deine Erlaubnis für HTTPS. Öffne diese Seite, um fortzufahren:',
  'retry': 'Erneut versuchen',
  'saveFailed': 'Diese Einstellung konnte nicht geändert werden. Versuche es erneut.',
  'failure.address': 'Auf diesem Computer wurde keine eindeutige private Netzwerkadresse gefunden. Um eine auszuwählen, starte mit --lan=<Adresse> neu.',
  'failure.listen': 'Die Adresse konnte nicht geöffnet werden: {detail}',
  'failure.missing': 'Tailscale wurde auf diesem Computer nicht gefunden. Installiere es, melde dich an und versuche es erneut.',
  'failure.stopped': 'Tailscale ist auf diesem Computer nicht verbunden. Verbinde es und versuche es erneut.',
  'failure.name': 'MagicDNS ist ausgeschaltet. Schalte es auf der DNS-Seite der Tailscale-Verwaltungskonsole ein und versuche es erneut.',
  'failure.serve': 'Tailscale konnte die Adresse nicht öffnen: {detail}',
  'failure.ended': 'Tailscale hat die Adresse geschlossen: {detail}',
} satisfies Record<NetworkAccessKey, string>

/** Russian dictionary. */
export const ru = {
  'title': 'Сетевой доступ',
  'description': 'Разрешите другим своим устройствам открывать эту страницу. Устройство, на котором выполнен вход, может выполнять команды от вашего имени.',
  'unavailable': 'Этот сервер запущен с собственным адресом. Чтобы использовать эти настройки, перезапустите его без параметров --host, --public-url и --tls.',
  'lan.title': 'Локальная сеть',
  'lan.hint': 'Для устройств в той же сети. Адрес использует HTTP, поэтому другие пользователи сети могут прочитать данные входа и вашу работу. Используйте сеть, которой доверяете.',
  'tailscale.title': 'Tailscale',
  'tailscale.hint': 'Для устройств в вашей сети tailnet, по HTTPS. Tailscale должен быть подключён на этом компьютере.',
  'launched': 'Включено для этого запуска параметром {option}.',
  'opening': 'Открывается…',
  'enableHttps': 'Tailscale требуется ваше разрешение на использование HTTPS. Откройте эту страницу, чтобы продолжить:',
  'retry': 'Повторить',
  'saveFailed': 'Не удалось изменить эту настройку. Повторите попытку.',
  'failure.address': 'На этом компьютере не удалось определить единственный адрес частной сети. Чтобы выбрать адрес, перезапустите с параметром --lan=<адрес>.',
  'failure.listen': 'Не удалось открыть адрес: {detail}',
  'failure.missing': 'Tailscale не найден на этом компьютере. Установите его, войдите в систему и повторите попытку.',
  'failure.stopped': 'Tailscale не подключён на этом компьютере. Подключите его и повторите попытку.',
  'failure.name': 'MagicDNS отключён. Включите его на странице DNS в консоли администратора Tailscale и повторите попытку.',
  'failure.serve': 'Tailscale не удалось открыть адрес: {detail}',
  'failure.ended': 'Tailscale закрыл адрес: {detail}',
} satisfies Record<NetworkAccessKey, string>

/** Portuguese dictionary. */
export const pt = {
  'title': 'Acesso à rede',
  'description': 'Permita que seus outros dispositivos abram esta página. Um dispositivo conectado à conta pode executar comandos em seu nome.',
  'unavailable': 'Este servidor foi iniciado com um endereço próprio. Para usar estas configurações, reinicie-o sem as opções --host, --public-url e --tls.',
  'lan.title': 'Rede local',
  'lan.hint': 'Para dispositivos na mesma rede. O endereço usa HTTP, então outras pessoas na rede podem ler seu login e seu trabalho. Use uma rede em que você confia.',
  'tailscale.title': 'Tailscale',
  'tailscale.hint': 'Para dispositivos na sua tailnet, por HTTPS. O Tailscale precisa estar conectado neste computador.',
  'launched': 'Ativado nesta execução pela opção {option}.',
  'opening': 'Abrindo…',
  'enableHttps': 'O Tailscale precisa da sua permissão para usar HTTPS. Abra esta página para continuar:',
  'retry': 'Tentar novamente',
  'saveFailed': 'Não foi possível alterar esta configuração. Tente novamente.',
  'failure.address': 'Não foi encontrado um único endereço de rede privada neste computador. Para escolher um, reinicie com --lan=<endereço>.',
  'failure.listen': 'Não foi possível abrir o endereço: {detail}',
  'failure.missing': 'O Tailscale não foi encontrado neste computador. Instale-o, entre na sua conta e tente novamente.',
  'failure.stopped': 'O Tailscale não está conectado neste computador. Conecte-o e tente novamente.',
  'failure.name': 'O MagicDNS está desativado. Ative-o na página DNS do console de administração do Tailscale e tente novamente.',
  'failure.serve': 'O Tailscale não conseguiu abrir o endereço: {detail}',
  'failure.ended': 'O Tailscale fechou o endereço: {detail}',
} satisfies Record<NetworkAccessKey, string>
