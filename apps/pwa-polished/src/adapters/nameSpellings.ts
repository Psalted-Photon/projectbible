/**
 * The same name, spelled another way.
 *
 * The people pack files everyone under the KJV's spelling, so a newer
 * translation's "Quirinius" finds nobody: his bio is under "Cyrenius". Most
 * differences are small enough for foldNameSpelling to see through. The rest
 * are listed here by hand.
 *
 * The list came from the Word Links pack: every name in the NET, BSB and WEB
 * was set beside the KJV's word for the same Greek or Hebrew, and the ones the
 * lookup couldn't reach were read through one at a time. Peoples (Israelites),
 * titles (Rabbi, Teacher) and names standing for somebody else (Joshua, where
 * the KJV prints "Jesus") were left out on purpose.
 *
 * A name that also belongs to other people is safe to list: with a verse to go
 * on, a spelling from here only counts for someone who is in that passage.
 */

/** The people pack's spelling → how the newer translations spell it. A tap
 *  stops at a hyphen, so Jerub-Baal is listed as the piece that gets tapped. */
const OTHER_SPELLINGS: Record<string, string[]> = {
  // New Testament
  amplias: ['Ampliatus'],
  aram: ['Arni'],
  barsabas: ['Barsabbas'],
  beelzebub: ['Beelzebul'],
  cleophas: ['Clopas'],
  cyrenius: ['Quirinius'],
  diana: ['Artemis'],
  elmodam: ['Elmadam'],
  janna: ['Jannai'],
  joanna: ['Joanan'],
  jonan: ['Jonam'],
  jonas: ['John', 'Jonah'],
  jose: ['Joshua'],
  joseph: ['Josech'],
  joses: ['Joseph'],
  juda: ['Joda', 'Judah'],
  menan: ['Menna'],
  nagge: ['Naggai'],
  nicolas: ['Nicolaus'],
  phebe: ['Phoebe'],
  rachab: ['Rahab'],
  salah: ['Sala'],
  salathiel: ['Shealtiel'],
  salmon: ['Sala'],
  semei: ['Semein'],
  stephanas: ['Stephanus'],
  urbane: ['Urbanus'],
  zorobabel: ['Zerubbabel'],

  // Old Testament
  abiezer: ['Iezer'],
  ader: ['Eder'],
  ahasuerus: ['Xerxes'],
  aholah: ['Oholah'],
  aholiab: ['Oholiab'],
  aholibah: ['Oholibah'],
  aholibamah: ['Oholibamah'],
  ahuzzath: ['Ahuzzah'],
  ammihud: ['Ammihur'],
  aphses: ['Happizzez'],
  arphaxad: ['Arpachshad'],
  ashur: ['Ashhur'],
  asnappar: ['Ashurbanipal', 'Osnappar'],
  basmath: ['Basemath'],
  birzavith: ['Birzaith'],
  chelluh: ['Cheluhi', 'Keluhi'],
  'chushan-rishathaim': ['Cushan', 'Rishathaim'],
  cononiah: ['Conaniah', 'Konaniah'],
  coz: ['Koz', 'Hakkoz'],
  cushi: ['Cushite'],
  dodanim: ['Rodanim'],
  dodavah: ['Dodavahu'],
  elah: ['Ela'],
  elihoenai: ['Eliehoenai'],
  elioenai: ['Eliehoenai', 'Eleoenai'],
  elipheleh: ['Eliphelehu'],
  habaiah: ['Hobaiah'],
  haggeri: ['Hagri'],
  hashabniah: ['Hashabneiah'],
  hashbadana: ['Hash', 'Baddanah'],
  heber: ['Eber'],
  hemdan: ['Hamran'],
  hezeki: ['Hizki'],
  hezekiah: ['Hizkiah'],
  hizkiah: ['Hezekiah'],
  hizkijah: ['Hezekiah'],
  hodaiah: ['Hodaviah'],
  homam: ['Heman'],
  hothan: ['Hotham'],
  huram: ['Abi'],
  huz: ['Uz'],
  igeal: ['Igal'],
  iphedeiah: ['Iphdeiah'],
  ishod: ['Ishhod'],
  isuah: ['Ishvah'],
  isui: ['Ishvi'],
  jaasau: ['Jaasu'],
  jadau: ['Jaddai', 'Iddo'],
  jahaziah: ['Jahzeiah'],
  jahaziel: ['Jachaziel'],
  jashub: ['Iob'],
  jecoliah: ['Jechiliah'],
  jehezekel: ['Jehezkel'],
  jehiel: ['Jechiel', 'Jehuel'],
  jehizkiah: ['Jechizkiah'],
  jehoaddan: ['Jehoaddin'],
  jehoahaz: ['Joahaz'],
  jehohanan: ['Jehochanan'],
  jehoiada: ['Jehoida', 'Joiada'],
  jehonathan: ['Jonathan'],
  jehoshaphat: ['Joshaphat'],
  jehubbah: ['Hubbah'],
  jeiel: ['Jeuel'],
  jerimoth: ['Jeremoth'],
  jerubbaal: ['Jerub'],
  jerubbesheth: ['Jerub', 'Besheth'],
  jesiah: ['Isshiah'],
  jeziah: ['Izziah'],
  jezliah: ['Izliah'],
  jezoar: ['Izhar', 'Zohar'],
  jibsam: ['Ibsam'],
  johanan: ['Jehohanan', 'Jehochanan', 'Jonathan'],
  joiada: ['Jehoiada'],
  josabad: ['Jozabad'],
  jotham: ['Jothan'],
  koz: ['Hakkoz', 'Hakoz'],
  maasiai: ['Maasai'],
  'malchi-shua': ['Malki', 'Shua'],
  malluch: ['Malluchi'],
  mezahab: ['Zahab'],
  micah: ['Mica'],
  micha: ['Mica', 'Mika'],
  nahshon: ['Nachshon'],
  nebai: ['Nobai'],
  nephusim: ['Nephushesim', 'Nephisim'],
  pashur: ['Pashhur'],
  peulthai: ['Peullethai'],
  'pharaoh-hophra': ['Hophra'],
  necho: ['Neco'],
  rezia: ['Rizia'],
  riphath: ['Diphath'],
  senuah: ['Hassenuah'],
  shalmai: ['Shamlai'],
  shelomith: ['Shelomoth'],
  'shethar-boznai': ['Shethar', 'Bozenai', 'Shetharbozenai'],
  shimhi: ['Shimei'],
  shuah: ['Shua'],
  shupham: ['Shephupham'],
  sisamai: ['Sismai'],
  sophereth: ['Hassophereth'],
  tatnai: ['Tattenai'],
  tikvah: ['Tokhath'],
  'tilgath-pilneser': ['Tiglath-pileser', 'Tiglath', 'Pileser', 'Tilgath', 'Pilneser'],
  'tubal-cain': ['Tubal'],
  unni: ['Unno'],
  vajezatha: ['Vaizatha'],
  zabad: ['Jozabad'],
  zabbud: ['Zaccur'],
  'zaphnath-paaneah': ['Zaphenath', 'Paneah'],
  zebudah: ['Zebidah'],
  zidkijah: ['Zedekiah'],
  zilthai: ['Zillethai'],
  zobebah: ['Hazzobebah'],
};

const PACK_SPELLINGS = new Map<string, string[]>();
for (const [pack, others] of Object.entries(OTHER_SPELLINGS)) {
  for (const other of others) {
    const key = other.toLowerCase();
    PACK_SPELLINGS.set(key, [...(PACK_SPELLINGS.get(key) ?? []), pack]);
  }
}

/** The people pack's spellings for a name it files another way; none for most. */
export function packSpellings(name: string): string[] {
  return PACK_SPELLINGS.get(name.trim().toLowerCase()) ?? [];
}

/**
 * A name reduced to the letters translations agree on, so "Zechariah" (NET)
 * and "Zacharias" (Theographic's KJV spelling) come out the same: k/ch/c,
 * z/s, a dropped h, doubled letters, e/a and o/u, ij/i, and the Greek -ias.
 * Kept strict on purpose. Looser rules (dropping a final s, allowing one more
 * letter off) were tried against the whole of NET and started matching
 * "Kings" to Jesus and "Samaria" to Zechariah.
 */
export function foldNameSpelling(word: string): string {
  return word.toLowerCase().replace(/[^a-z]/g, '')
    .replace(/^y/, 'j').replace(/ij/g, 'i').replace(/y/g, 'i')
    .replace(/(.)h/g, '$1').replace(/[kq]/g, 'c').replace(/z/g, 's')
    .replace(/e/g, 'a').replace(/o/g, 'u')
    .replace(/(.)\1+/g, '$1').replace(/ias$/, 'ia');
}
