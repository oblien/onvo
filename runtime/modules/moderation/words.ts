/**
 * The words the content filter goes by, in the languages ONVO speaks. Nothing leaves the server for it.
 *
 * `REFUSED` cannot be posted anywhere: hate against people for what they are, sexual abuse, anything sexual
 * about children, and telling somebody to end their life. Each entry has to be plain without its context, so
 * names, ordinary words and talk about a game ("I will kill you") do not belong here.
 *
 * `COARSE` is delivered blurred to people who keep their filter on. It may be wrong now and then, but a word that
 * is harmless in another language stays out: "hora" is an hour in Spanish, "suka" means to like in Indonesian.
 */
export const REFUSED = [
  // English
  'nigger', 'niggers', 'sandnigger', 'faggot', 'faggots', 'raghead', 'towelhead', 'wetback', 'gas the jews', 'heil hitler', 'sieg heil',
  'child porn', 'childporn', 'kiddie porn', 'preteen porn', 'loli porn', 'kill yourself', 'kill urself', 'kys', 'go hang yourself',
  'slit your wrists', 'i will rape you', 'gonna rape you', 'you should be raped',
  // Arabic
  'اقتل نفسك', 'اقتلي نفسك', 'روح انتحر', 'اباحية اطفال', 'سكس اطفال', 'ساغتصبك', 'رح اغتصبك', 'بغتصبك', 'يا عبد يا اسود', 'يا زنجي',
  // Bangla
  'নিজেকে মেরে ফেল', 'আত্মহত্যা কর', 'চাইল্ড পর্ন', 'তোকে ধর্ষণ করব', 'মালাউনের বাচ্চা',
  // Czech
  'zabij se', 'oběs se', 'dětské porno', 'zasraný cikán', 'zasranej cikán', 'znásilním tě',
  // German
  'bring dich um', 'häng dich auf', 'kinderporno', 'kinderpornos', 'judensau', 'drecksneger', 'scheiß neger', 'scheiss kanake', 'scheiß kanake', 'ich vergewaltige dich',
  // Greek
  'αυτοκτόνα', 'παιδική πορνογραφία', 'θα σε βιάσω', 'βρωμοεβραίε', 'παλιόμαυρε',
  // Spanish
  'mátate', 'suicídate', 'porno infantil', 'pornografía infantil', 'te voy a violar', 'negro de mierda', 'moro de mierda', 'judío de mierda', 'sudaca de mierda', 'maricón de mierda',
  // Persian
  'پورن کودک', 'بهت تجاوز میکنم', 'عرب سوسمارخور', 'کاکاسیاه',
  // Filipino
  'magpakamatay ka', 'magpakamatay ka na', 'rereypin kita',
  // French
  'suicide toi', 'va te suicider', 'va te pendre', 'pédopornographie', 'je vais te violer', 'sale juif', 'sale arabe', 'sale nègre', 'sale pédé', 'bougnoule',
  // Hindi
  'खुद को मार डालो', 'ख़ुद को मार डालो', 'आत्महत्या कर ले', 'आत्महत्या कर लो', 'चाइल्ड पोर्न', 'तेरा बलात्कार', 'तेरा रेप',
  // Hungarian
  'öld meg magad', 'gyerekpornó', 'büdös cigány', 'büdös zsidó', 'megerőszakollak',
  // Indonesian and Malay
  'bunuh diri sana', 'bunuh dirimu', 'bunuh diri aja', 'porno anak', 'pornografi kanak kanak', 'cina babi', 'keling pariah', 'gua perkosa lu', 'aku rogol kau',
  // Italian
  'ucciditi', 'vai a suicidarti', 'pedopornografia', 'ti stupro', 'negro di merda', 'ebreo di merda', 'frocio di merda',
  // Dutch
  'pleeg zelfmoord', 'maak jezelf dood', 'hang jezelf op', 'ik verkracht je', 'kankerneger', 'kankerjood', 'kankerturk', 'kankermarokkaan',
  // Polish
  'zabij się', 'powieś się', 'dziecięca pornografia', 'zgwałcę cię', 'czarnuch', 'czarnuchy', 'jebany żyd',
  // Portuguese
  'vai se matar', 'se mate logo', 'pornografia infantil', 'vou te estuprar', 'preto de merda', 'judeu de merda', 'viado de merda',
  // Romanian
  'sinucide te', 'omoară te', 'pornografie infantilă', 'te violez', 'țigan împuțit',
  // Russian and Ukrainian
  'убей себя', 'детское порно', 'я тебя изнасилую', 'ниггер', 'черномазый', 'жидовская морда', 'убий себе', 'вбий себе', 'дитяче порно', 'я тебе зґвалтую', 'жидівська морда',
  // Swedish
  'döda dig själv', 'ta livet av dig', 'barnporr', 'jävla neger', 'jävla blatte', 'jag ska våldta dig',
  // Turkish
  'kendini öldür', 'git intihar et', 'çocuk pornosu', 'sana tecavüz', 'pis yahudi', 'pis zenci', 'pis ermeni', 'pis kürt',
  // Urdu
  'خودکشی کر لو', 'خودکشی کر لے', 'چائلڈ پورن', 'تیرا ریپ',
  // Vietnamese
  'tự tử đi', 'khiêu dâm trẻ em', 'phim sex trẻ em', 'tao hiếp mày',
];

/** Written without spaces between words, so these count wherever they stand. */
export const REFUSED_ANYWHERE = [
  '自殺しろ', '児童ポルノ', 'ロリポルノ', 'レイプしてやる', '朝鮮人死ね', '자살해라', '자살해버려', '아동포르노', '아동 포르노', '강간해버', '깜둥이', '쪽바리', '짱깨',
  '去自杀', '去自殺', '儿童色情', '兒童色情', '幼女色情', '强奸你', '強姦你', '黑鬼', '支那猪', '支那豬', 'ไปฆ่าตัวตาย', 'ฆ่าตัวตายซะ', 'หนังโป๊เด็ก', 'ข่มขืนมึง',
];

export const COARSE = [
  'fuck', 'fucker', 'fucking', 'fucked', 'motherfucker', 'bitch', 'bitches', 'cunt', 'cunts', 'whore', 'slut', 'sluts', 'asshole', 'dickhead', 'cock', 'pussy', 'nigga', 'niggas',
  'chink', 'tranny', 'retarded', 'porn', 'nudes', 'send nudes', 'blowjob', 'handjob', 'jerk off', 'i will kill you', 'go die',
  'كس امك', 'كسمك', 'كس اختك', 'شرموطة', 'قحبة', 'عاهرة', 'زبي', 'منيوك', 'نيك امك', 'انيك امك', 'خول', 'ابن الكلب', 'ابن الشرموطة', 'سكس',
  'মাগি', 'খানকি', 'চুদি', 'বোকাচোদা', 'শুয়োরের বাচ্চা', 'do kurvy', 'ty kurvo', 'píča', 'pičo', 'zmrd', 'čurák', 'debil', 'mrdat',
  'fotze', 'hurensohn', 'hure', 'schlampe', 'wichser', 'arschloch', 'missgeburt', 'ficken', 'fick dich', 'schwuchtel',
  'μαλάκα', 'μαλάκας', 'πουτάνα', 'γαμώ', 'γαμιέσαι', 'μουνί', 'καριόλα', 'puta', 'puto', 'hijo de puta', 'coño', 'gilipollas', 'pendejo', 'cabrón', 'verga', 'maricón', 'muérete',
  'کیر', 'خودتو بکش', 'خودت را بکش', 'جنده', 'مادرجنده', 'کونی', 'حرومزاده', 'putangina', 'tangina', 'gago', 'tarantado', 'kantot', 'pokpok', 'puki',
  'pute', 'salope', 'connard', 'connasse', 'enculé', 'fils de pute', 'nique ta mère', 'ntm', 'pédé', 'tapette',
  'मादरचोद', 'भोसड़ी', 'भोसडीके', 'चूतिया', 'रंडी', 'बहनचोद', 'गांडू', 'madarchod', 'bhenchod', 'chutiya', 'geci', 'kurva anyád', 'baszd meg', 'fasz', 'faszfej', 'picsa', 'buzi',
  'kontol', 'memek', 'ngentot', 'bangsat', 'anjing lu', 'jancok', 'puki mak', 'pukimak', 'sial kau', 'cazzo', 'puttana', 'stronzo', 'stronza', 'vaffanculo', 'frocio', 'muori',
  'kut', 'kutwijf', 'hoer', 'klootzak', 'kankerlijer', 'flikker', 'kurwa', 'chuj', 'pizda', 'jebać', 'jebany', 'skurwysyn', 'cwel', 'pedał', 'dziwka',
  'caralho', 'porra', 'filho da puta', 'viado', 'arrombado', 'vagabunda', 'buceta', 'pau no cu', 'muie', 'curvă', 'futu ți', 'mă ta', 'poponar', 'cioroi',
  'хуй', 'хуйло', 'пизда', 'пиздец', 'ебать', 'ебал', 'блядь', 'бля', 'сука', 'шлюха', 'мудак', 'пидор', 'пидорас', 'гандон', 'сдохни', 'хуйня', 'курва', 'їбати', 'єбать', 'підор', 'здохни',
  'fitta', 'kuk', 'jävla', 'knulla', 'bög', 'subba', 'amk', 'amına', 'orospu', 'orospu çocuğu', 'siktir', 'sikeyim', 'piç', 'ibne', 'göt', 'yarrak', 'kahpe',
  'مادرچود', 'بہن چود', 'رنڈی', 'گانڈو', 'چوتیا', 'địt mẹ', 'đụ má', 'lồn', 'cặc', 'đĩ', 'con đĩ', 'mày chết đi',
];

export const COARSE_ANYWHERE = [
  'くたばれ', '死ね', 'まんこ', 'ちんこ', 'ヤリマン', 'クソ野郎', '씨발', '시발', '병신', '좆', '창녀', '개새끼', '보지', '뒈져', '他妈的', '他媽的', '操你妈', '操你媽', '傻逼', '傻屄', '婊子', '去死',
  '妈的', '賤人', '贱人', '幹你娘', 'ควย', 'เหี้ย', 'เย็ด', 'หี', 'อีดอก', 'ไอ้สัตว์', 'กะหรี่',
];
