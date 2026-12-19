const path = require('path');
const { loadDotEnv } = require('./src/lib/env');
loadDotEnv(path.join(__dirname, '.env'));
/**
 * ════════════════════════════════════════════════════════════════════════════════
 *  config.js — تنها جای تغییر تنظیمات برنامهٔ «تک‌تیرانداز» (ton-sniper)
 *  ─ همهٔ کلیدها، سیدها، سقف‌ها، انفجار، مقصدها، پایداری — فقط همین فایل.
 *  ─ این نسخه در همین برنچ کامیت شده است (مخزن خصوصی) تا دیپلوی روی سرور/ریلوی
 *    بدون خطای «Cannot find module '../config'» کار کند. مقصدها فقط آدرس عمومی‌اند،
 *    سیدِ آدرس‌های مقصد در هیچ‌جای مخزن نیست.
 *
 *  ░ راهنمای افزودن ولت ░
 *    • ولت ۲۴ کلمه‌ای جدید  → یک خط به WALLETS_24 اضافه کنید.
 *    • ولت ۱۲ کلمه‌ای جدید  → یک خط به WALLETS_12 اضافه کنید.
 *    • قفل بودن v5 یک ولت   → در همان ولت 'v5R1' را از fire بردارید
 *      (روی v5 گوش می‌دهد ولی شلیک نمی‌کند — برداشت از ولت قفل ممکن نیست).
 *    • کلید جدید             → TONAPI_KEYS / TONCENTER_KEYS با سقف واقعی cap.
 *    بعد از تغییر: ./stop.sh && ./start.sh
 *
 *  ░ نسخه‌های پشتیبانی‌شده ░  v3R1 · v3R2 · v4R2 · v5R1
 *    (v3R1 به‌تازگی اضافه شده؛ در listen/fire مثل بقیه قابل انتخاب است)
 * ════════════════════════════════════════════════════════════════════════════════
 */

// ─────────── ۱) حالت اجرا ───────────
//  'dev' = تست‌نت | 'production' = مین‌نت
const MODE = process.env.SNIPER_MODE || 'production';
const NETWORK = MODE === 'production' ? 'mainnet' : 'testnet';

// ─────────── ۲) نسخه‌های ولت ───────────
//  ALL_VERSIONS = همهٔ نسخه‌هایی که برنامه پشتیبانی می‌کند (v3R1 به‌تازگی اضافه شده)
//  WATCHED      = نسخه‌هایی که «این دستهٔ ولت‌ها» رویشان گوش داده می‌شود و از آن‌ها شلیک
//                 می‌شود. v5R1 عمداً بیرون است: برداشت از v5 (۲FA) ممکن نیست، پس نه
//                 گوش دادن لازم است نه شلیک. هر ولت می‌تواند لیست خودش را داشته باشد
//                 (مثلاً یک ولت خاص روی v5 هم گوش بدهد/شلیک کند).
const ALL_VERSIONS = ['v3R1', 'v3R2', 'v4R2', 'v5R1'];
const WATCHED = ['v3R1', 'v3R2', 'v4R2'];
//  نسخه‌های ولت‌های تست: هر چهار نسخه (خواستهٔ کاربر: «روی آدرس‌های نسخهٔ ۵ و ۴ و ۳»)
const TEST_VERSIONS = ['v3R1', 'v3R2', 'v4R2', 'v5R1'];

// ─────────── ۳) ولت‌های ۲۴ کلمه‌ای تحت نظارت ───────────
const WALLETS_24 = [
  { id: 'W01', mnemonic: 'trick curve best traffic goose lion either replace flip busy hand wave taste reform exhibit feel above ladder spell imitate prosper believe comfort trumpet', listen: WATCHED, fire: WATCHED },
  { id: 'W02', mnemonic: 'during six shoot copy resource can abandon wall glory roast spoon burden scan kiwi sense smile must rival refuse happy betray sweet tray flash', listen: WATCHED, fire: WATCHED },
  { id: 'W03', mnemonic: 'absent battle stamp quit that quick fade over open universe artwork price solar dash gallery left need network cycle blossom target business nothing online', listen: WATCHED, fire: WATCHED },
  { id: 'W04', mnemonic: 'equal army ridge rough option depend possible glue where robot either switch symptom load web okay enforce fresh abuse sting neither two sample ski', listen: WATCHED, fire: WATCHED },
  { id: 'W05', mnemonic: 'sick valid garden barely victory hand hurdle question army universe erupt ceiling city guitar cloud vendor never depth dish pill pepper wool bag slow', listen: WATCHED, fire: WATCHED },
  { id: 'W06', mnemonic: 'real demand record rifle meadow spatial address level inmate upon arch cup narrow scrap day taxi acquire ring length hint amazing abstract find trick', listen: WATCHED, fire: WATCHED },
  { id: 'W07', mnemonic: 'muffin guess nasty present other marble first quarter budget enemy youth rally engage tuition age topple run hard indoor decade draw steel hundred rule', listen: WATCHED, fire: WATCHED },
  { id: 'W08', mnemonic: 'bracket nerve moment dizzy brass company exist club carbon place fox develop weekend tired claw begin ozone category book like review dose foil cheap', listen: WATCHED, fire: WATCHED },
  { id: 'W09', mnemonic: 'shy april dad twelve neutral pony glow setup amateur until prison lamp garment move code abstract bitter answer liberty space horse load daughter hair', listen: WATCHED, fire: WATCHED },
  { id: 'W10', mnemonic: 'alcohol curtain improve produce water slam hedgehog acoustic object bicycle cousin beef gap sustain cinnamon risk ginger scissors timber betray kiwi arctic siege question', listen: WATCHED, fire: WATCHED },
  { id: 'W11', mnemonic: 'vocal vote door swap custom pulp decrease lion cement tank oblige wear group napkin mouse hill lottery rocket process innocent toss six marble power', listen: WATCHED, fire: WATCHED },
  { id: 'W12', mnemonic: 'all wall market fossil spot angry excess airport stereo lady spare explain era dilemma dwarf snack cushion ball general lucky poverty analyst razor fever', listen: WATCHED, fire: WATCHED },
  { id: 'W13', mnemonic: 'help abstract develop shock that behind crater faith boat grace sting two local shield earth possible undo weird chef silk online punch float evil', listen: WATCHED, fire: WATCHED },
  { id: 'W14', mnemonic: 'renew kitchen north piano female wall huge shield present farm hello leader kind maid napkin corn mask hood off rebuild nest oven venture cause', listen: WATCHED, fire: WATCHED },
  { id: 'W15', mnemonic: 'name crawl noble pulse crush tiny host flash dad sure rail powder local engine hour ability ski urge acoustic arch jeans recall noise scan', listen: WATCHED, fire: WATCHED },
  { id: 'W16', mnemonic: 'dawn need leader hope spirit office nothing print march neck control bachelor candy disorder robust caught balance faith window hat minute final coffee problem', listen: WATCHED, fire: WATCHED },
  { id: 'W17', mnemonic: 'occur purchase chef drip cart movie sibling method top priority chest stable device limit enlist bottom voice kite hockey era attack brass tired pyramid', listen: WATCHED, fire: WATCHED },
  { id: 'W18', mnemonic: 'ripple very father cabbage trouble inner swamp tired power leave gain submit drill penalty human turkey envelope minor bronze cinnamon trouble hedgehog school sight', listen: WATCHED, fire: WATCHED },
  { id: 'W19', mnemonic: 'impulse bronze fox acid bus creek amount fluid tool verb silent lesson inspire quit camp problem matter detail picnic anchor topple pen snack melody', listen: WATCHED, fire: WATCHED },
  { id: 'W20', mnemonic: 'hole salon badge earn offer special second hedgehog innocent know razor scissors arch master wasp spare hockey thrive apology praise laugh oak rescue kick', listen: WATCHED, fire: WATCHED },
  { id: 'W21', mnemonic: 'loop movie estate spatial small into tissue often amateur street tonight smooth raise dizzy desert penalty desert south chair old sound prepare left adjust', listen: WATCHED, fire: WATCHED },
  { id: 'W22', mnemonic: 'uphold aim ethics used click diagram among friend veteran boost rocket virus lottery work agent sun pond state chimney unknown drink issue brisk scatter', listen: WATCHED, fire: WATCHED },
  { id: 'W23', mnemonic: 'nasty just truth genre grocery theory key unfold reveal filter safe proof harvest skin satisfy fuel sibling letter garment gift will smart dust super', listen: WATCHED, fire: WATCHED },
  { id: 'W24', mnemonic: 'chair early tip peanut purse old insane drink exotic lyrics amazing demand cruise coil screen hungry riot bridge notable stage dad long nerve tide', listen: WATCHED, fire: WATCHED },
  { id: 'W25', mnemonic: 'address gaze sign merge foster wish direct purity regular place beyond room fringe ramp inquiry certain swing oxygen win draw major tomorrow render unit', listen: WATCHED, fire: WATCHED },
  { id: 'W26', mnemonic: 'caught twin enact awesome slogan emotion goose route lend trigger gown fossil dove rookie ability erase ticket story tray edit wasp pioneer effort symbol', listen: WATCHED, fire: WATCHED },
  { id: 'W27', mnemonic: 'inner color matter solid merge ridge sniff anger puppy tape page area october measure since clerk grant school will opinion report elbow fit sauce', listen: WATCHED, fire: WATCHED },
  { id: 'W28', mnemonic: 'drum sausage dance fold task ivory question bind tower what arena just picture dust yellow drum trouble all output empower present bottom level mix', listen: WATCHED, fire: WATCHED },
  { id: 'W29', mnemonic: 'document congress guard awesome endorse wish utility grab school office sound hair life cotton notice all gauge near genius whale loyal term project body', listen: WATCHED, fire: WATCHED },
  { id: 'W30', mnemonic: 'laugh rough victory punch master liar wear island puppy ride buzz maximum town address lumber glad broken sudden riot hurry kid second shed person', listen: WATCHED, fire: WATCHED },
  { id: 'W31', mnemonic: 'rival evolve improve armed audit cup crater brand add fame hazard twelve minor afford climb recipe portion sock potato rescue clarify wage weekend switch', listen: WATCHED, fire: WATCHED },
  { id: 'W32', mnemonic: 'street solid board street ceiling cotton alone arena best pact suspect rhythm knife bargain myth veteran tide enlist ugly save reveal poem chuckle upset', listen: WATCHED, fire: WATCHED },
  { id: 'W33', mnemonic: 'slice erosion reward chief used join gas sell tail lion army runway alien shadow shrug artist boat agree recipe outdoor torch rule offer avocado', listen: WATCHED, fire: WATCHED },
  { id: 'W34', mnemonic: 'tattoo nerve knee express over economy liar bitter miracle cradle rely stove cactus mountain glimpse flip consider twenty life kind congress forward praise evolve', listen: WATCHED, fire: WATCHED },
  { id: 'W35', mnemonic: 'hidden violin roast strong alien donor victory net gain album jaguar aunt pride female help term fragile sight setup dilemma breeze figure perfect business', listen: WATCHED, fire: WATCHED },
  { id: 'W36', mnemonic: 'pave modify pair later burst trash silly company antique grunt gesture addict wash elbow stage gas crane cliff priority comic analyst twice amount aisle', listen: WATCHED, fire: WATCHED },
  { id: 'W37', mnemonic: 'peace mixture fringe gold father festival drink enforce follow fit reunion potato silent push magnet dash multiply oven limb height laugh diamond love awful', listen: WATCHED, fire: WATCHED },
  //  W38 — ولت تستِ برداشت (اول روی همین تست می‌کنیم: آیا برداشت درست انجام می‌شود؟)
  { id: 'W38', mnemonic: 'mirror elephant ill index slot gallery arrive visit abstract stone future panther intact vanish spider waste august upset camera talent address kiss pull always', listen: WATCHED, fire: WATCHED },
  //  W56 — ولت تستِ ۲۴ کلمه‌ای (وکتور عمومی BIP39: abandon×23 + art) روی هر چهار نسخه
  { id: 'W56', mnemonic: 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon art', listen: TEST_VERSIONS, fire: TEST_VERSIONS, poolTarget: 120 },
];

// ─────────── ۳ج) ولت‌های تست (۱۲ کلمه‌ای) ───────────
//  ⚠ هشدار مهم: این سیدها **عمومی** و شناخته‌شده‌اند (وکتورهای تست BIP39). هر کسی
//  می‌تواند با همین کلمات ولت را باز کند؛ پس روی مین‌نت هرگز پول واقعی به این
//  آدرس‌ها نفرست. فقط برای تست/تست‌نت و شبیه‌سازی.
//  poolTarget: 120 ⇒ برای تست کافی است و حافظه/CPU را نصف می‌کند (قابل تغییر).
const WALLETS_12 = [
  { id: 'W39', mnemonic: 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about', listen: TEST_VERSIONS, fire: TEST_VERSIONS, poolTarget: 120 },
  { id: 'W40', mnemonic: 'sell sell sell sell sell sell sell sell sell sell sell sell', listen: TEST_VERSIONS, fire: TEST_VERSIONS, poolTarget: 120 },
  { id: 'W41', mnemonic: 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon cactus', listen: TEST_VERSIONS, fire: TEST_VERSIONS, poolTarget: 120 },
  { id: 'W42', mnemonic: 'test test test test test test test test test test test junk', listen: TEST_VERSIONS, fire: TEST_VERSIONS, poolTarget: 120 },
  { id: 'W43', mnemonic: 'word word word word word word word word word word word word', listen: TEST_VERSIONS, fire: TEST_VERSIONS, poolTarget: 120 },
  { id: 'W44', mnemonic: 'legal winner thank year wave sausage worth useful legal winner thank yellow', listen: TEST_VERSIONS, fire: TEST_VERSIONS, poolTarget: 120 },
  { id: 'W45', mnemonic: 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong', listen: TEST_VERSIONS, fire: TEST_VERSIONS, poolTarget: 120 },
  { id: 'W46', mnemonic: 'more more more more more more more more more more more more', listen: TEST_VERSIONS, fire: TEST_VERSIONS, poolTarget: 120 },
  { id: 'W47', mnemonic: 'noble noble noble noble noble noble noble noble noble noble noble noble', listen: TEST_VERSIONS, fire: TEST_VERSIONS, poolTarget: 120 },
  { id: 'W48', mnemonic: 'blue blue blue blue blue blue blue blue blue blue blue blue', listen: TEST_VERSIONS, fire: TEST_VERSIONS, poolTarget: 120 },
  { id: 'W49', mnemonic: 'kick kick kick kick kick kick kick kick kick kick kick kick', listen: TEST_VERSIONS, fire: TEST_VERSIONS, poolTarget: 120 },
  { id: 'W50', mnemonic: 'yellow yellow yellow yellow yellow yellow yellow yellow yellow yellow yellow yellow', listen: TEST_VERSIONS, fire: TEST_VERSIONS, poolTarget: 120 },
  { id: 'W51', mnemonic: 'half half half half half half half half half half half half', listen: TEST_VERSIONS, fire: TEST_VERSIONS, poolTarget: 120 },
  { id: 'W52', mnemonic: 'escape escape escape escape escape escape escape escape escape escape escape escape', listen: TEST_VERSIONS, fire: TEST_VERSIONS, poolTarget: 120 },
  { id: 'W53', mnemonic: 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon cool', listen: TEST_VERSIONS, fire: TEST_VERSIONS, poolTarget: 120 },
  { id: 'W54', mnemonic: 'candy maple cake sugar pudding cream honey rich smooth crumble sweet treat', listen: TEST_VERSIONS, fire: TEST_VERSIONS, poolTarget: 120 },
  { id: 'W55', mnemonic: 'beef beef beef beef beef beef beef beef beef beef beef beef', listen: TEST_VERSIONS, fire: TEST_VERSIONS, poolTarget: 120 },
];

// ─────────── ۴) خزانهٔ تست (فقط ابزار تست؛ در پروداکشن بی‌استفاده) ───────────
const TREASURY = {
  id: 'TREASURY',
  //  خزانهٔ فعال (خواستهٔ کاربر): «jacket water today sword …» — آدرس v4R2
  mnemonic: 'jacket water today sword regret cereal figure banana hard hybrid bright carpet salon essay sketch amused able bottom reveal arena dawn latin cluster thrive',
  raw: '0:63f514364251105955e6977d3d4fd8ca7f48052a6fd49f1bd65dc51488440554', // UQBj9RQ2QlEQWVXml309T9jKf0gFKm_UnxvWXcUUiEQFVIHX (v4R2)
};

// ─────────── ۵) مقصد همهٔ برداشت‌ها ───────────
//  'single' → همهٔ برداشت‌ها به یک آدرس (تست — پول به خزانه برمی‌گردد)
//  'pool'   → چرخشی بین آدرس‌های pool (پروداکشن — ظاهر طبیعی برداشت‌ها)
const DEST = {
  //  برای تستِ برداشت روی W38: 'single' ⇒ همهٔ برداشت‌ها به خزانه می‌روند.
  //  بعد از تست، `SNIPER_DEST_MODE=pool` یا همین‌جا 'pool' کن.
  mode: process.env.SNIPER_DEST_MODE || 'single',
  single: TREASURY.raw,
  pool: [
    // >>> DEST_POOL_ADDRESSES <<<  (ابزار gen-wallets آدرس‌ها را اینجا می‌گذارد)
    '0:ae95fa40718e820acd00a403139cc9330453cc9dca2be2419e05b717ea62a733', // UQCulfpAcY6CCs0ApAMTnMkzBFPMncor4kGeBbcX6mKnM5Dz (v4R2)
    '0:58311747e6144740057cf5ffae1b28dc4f7b2b5c98c7443012279bd0ad469f16', // EQBYMRdH5hRHQAV89f-uGyjcT3srXJjHRDASJ5vQrUafFj5V (v5R1)
    '0:ae24d14df8ebf4e78a89ff750242db421fed33d7ecef9b4380e420df77d64681', // UQCuJNFN-Ov054qJ_3UCQttCH-0z1-zvm0OA5CDfd9ZGgWY_ (v3R2)
    '0:dd1bbf00e44db7bf0ded8d532a5f078a7e27bfcd3072a71d6f5bd9a9563e2f1a', // UQDdG78A5E23vw3tjVMqXweKfie_zTBypx1vW9mpVj4vGsJC (v4R2)
    '0:301657b6078ab7aee036bad1eff449e8d37d07155717140f7e5a3dc54c603e5f', // EQAwFle2B4q3ruA2utHv9Eno030HFVcXFA9-Wj3FTGA-Xyic (v5R1)
    '0:08e21958ac850a1b9f2586c0d4ea7298b44bbd33f7118b6e882adc36c8471b71', // UQAI4hlYrIUKG58lhsDU6nKYtEu9M_cRi26IKtw2yEcbcWmp (v3R2)
    '0:38aa41c955c0d8e21bded0bcf820aec11f61874fd7efd6d2c2999bc1fe097c38', // UQA4qkHJVcDY4hve0Lz4IK7BH2GHT9fv1tLCmZvB_gl8OFF- (v4R2)
    '0:9a961c2161e4511231c044686cfd1ea477373ae5b24ad6cb6685ab36cb43897a', // EQCalhwhYeRREjHARGhs_R6kdzc65bJK1stmhas2y0OJeh6f (v5R1)
    '0:39b144891348fe369795568bb0f7b4b29b9e199aea3e89dbc7dfa3671fc36ea2', // UQA5sUSJE0j-NpeVVouw97Sym54Zmuo-idvH36NnH8NuopJV (v3R2)
    '0:b2a1f235661410999a8cfdd1a90474760e09d9a3f4b43f961d5b721c0703138d', // UQCyofI1ZhQQmZqM_dGpBHR2DgnZo_S0P5YdW3IcBwMTjVEw (v4R2)
    '0:dadb09bae449dd40b201cff01d0d1d64e32fcfc6fc849547548888d22930a741', // EQDa2wm65EndQLIBz_AdDR1k4y_PxvyElUdUiIjSKTCnQT0Q (v5R1)
    '0:61adb0f8132e5e1655e22727541161b5c01b333f3f74e4eecd4b068b5912ffab', // UQBhrbD4Ey5eFlXiJydUEWG1wBszPz905O7NSwaLWRL_qwOd (v3R2)
    '0:e577ef79c60b143cddeb193ed47e6fabe17a889b810c3173d67747d47844b7e3', // UQDld-95xgsUPN3rGT7Ufm-r4XqIm4EMMXPWd0fUeES345PM (v4R2)
    '0:0e9c3263569ccfc4252a23532508f28f9da3574b19ff0fc6b0c150fa3a7e5db9', // EQAOnDJjVpzPxCUqI1MlCPKPnaNXSxn_D8awwVD6On5duY_S (v5R1)
    '0:f2755d584a4d9eeee185acdb0192a26c7bcd4d38e7758d98d2915a21cef91d2d', // UQDydV1YSk2e7uGFrNsBkqJse81NOOd1jZjSkVohzvkdLWrf (v3R2)
    '0:8dfbd518ac26282a5f92a95dcac26d8118550d9c0b8a56e0f4a19a5db505b069', // UQCN-9UYrCYoKl-SqV3Kwm2BGFUNnAuKVuD0oZpdtQWwaQWI (v4R2)
    '0:55991382ec4703e040bf2dcb8022bdf5423919f00f74acdc371c8b3678b24ba1', // EQBVmROC7EcD4EC_LcuAIr31QjkZ8A90rNw3HIs2eLJLoaeU (v5R1)
    '0:1a8a978a8bda570ce3dfa351c76c533a98607b1b0b171b78deb6eced660ea203', // UQAaipeKi9pXDOPfo1HHbFM6mGB7GwsXG3jetuztZg6iAyKJ (v3R2)
    '0:0b2a0d3a4526f537f98aa121083c573121712f8524db17cfcb7b3370d6940ac0', // UQALKg06RSb1N_mKoSEIPFcxIXEvhSTbF8_LezNw1pQKwMIs (v4R2)
    '0:be93de36838f898dd6c8bb6db7ea0340578239e3cee2a7196ce6b5ef59a8a5d2', // EQC-k942g4-JjdbIu2236gNAV4I5487ipxls5rXvWail0l96 (v5R1)
    '0:8321217ea4a08bb202092e62534a8bffd6f49b5ea0efc332024807530d25f47f', // UQCDISF-pKCLsgIJLmJTSov_1vSbXqDvwzICSAdTDSX0fwoU (v3R2)
    '0:c18dc232fef023641595d05f4d29bb9902eb7f2269fcd85341fb616da3c66eec', // UQDBjcIy_vAjZBWV0F9NKbuZAut_Imn82FNB-2Fto8Zu7KAL (v4R2)
    '0:d050a19282e46eaf36c4e4cf22cc5b65108717a0730f4ab95ac3d64374b6e43c', // EQDQUKGSguRurzbE5M8izFtlEIcXoHMPSrlaw9ZDdLbkPC90 (v5R1)
    '0:1e486b145c3e0ed83b61ac691b1155d93064dbeb23bc1215fb24a2668ee24d14', // UQAeSGsUXD4O2DthrGkbEVXZMGTb6yO8EhX7JKJmjuJNFEiG (v3R2)
    '0:1cda578944bddda4889a9c415c865671c4e036f2b8eccaa0d2299660fe21df85', // UQAc2leJRL3dpIianEFchlZxxOA28rjsyqDSKZZg_iHfhVH1 (v4R2)
    '0:f4d5b5d23138772eb3d858b79e12e65708864a55ff8f2a0185c1fcc5fd61ad52', // EQD01bXSMTh3LrPYWLeeEuZXCIZKVf-PKgGFwfzF_WGtUsD6 (v5R1)
    '0:e6fd245bf5be409576cc49945b075336a6db4f461aff294e0ad984fbd8b8bcd0', // UQDm_SRb9b5AlXbMSZRbB1M2pttPRhr_KU4K2YT72Li80HC6 (v3R2)
    '0:a8d77420408918a274777cae728d73d60f6ef49f0d58ec6fee9b554fb34adfdb', // UQCo13QgQIkYonR3fK5yjXPWD270nw1Y7G_um1VPs0rf2-dC (v4R2)
    '0:19d04a2874d145d33977e206e4d280f2f80291440fa39a18b7c521d58874167e', // EQAZ0EoodNFF0zl34gbk0oDy-AKRRA-jmhi3xSHViHQWfn0U (v5R1)
    '0:e8f62c324a02fdf52f68b2fd6c046db574cd6da26d09ad65c545206cbdd5e13b', // UQDo9iwySgL99S9osv1sBG21dM1tom0JrWXFRSBsvdXhOwq_ (v3R2)
    '0:0ce4ea6dcf2a7a96122e67f53647b56ba529c6e1c0d9fef9fa6a6fbf6c7790a2', // UQAM5Optzyp6lhIuZ_U2R7VrpSnG4cDZ_vn6am-_bHeQomJq (v4R2)
    '0:1b1b06df4384bf3e55934a663847d03f363fb234afd5db5ef6c0f4e773d493e0', // EQAbGwbfQ4S_PlWTSmY4R9A_Nj-yNK_V2172wPTnc9ST4GA- (v5R1)
    '0:9817962cea86fdb4b30351de51a86de23a01c0dffd75d8d4286a840f87067d01', // UQCYF5Ys6ob9tLMDUd5RqG3iOgHA3_112NQoaoQPhwZ9AWJn (v3R2)
    '0:236b00a5a247daf083a68e0c077fbff0104afd5bdf09a71cfcff9cb4227dc2f9', // UQAjawClokfa8IOmjgwHf7_wEEr9W98Jpxz8_5y0In3C-ZhL (v4R2)
    '0:a4aab2243cb0274dfdde3931450da9bb090395dd94450354c746f0a3f2d217ef', // EQCkqrIkPLAnTf3eOTFFDam7CQOV3ZRFA1THRvCj8tIX7x8w (v5R1)
    '0:bb8df70816945fc728fdcb9d6c6c082834edfde4c4de7e09474194f36b007b00', // UQC7jfcIFpRfxyj9y51sbAgoNO395MTefglHQZTzawB7ANdU (v3R2)
    '0:23a16ee7cf5e3f7f1ef2ac91bf1d8601fc712de2446cc99c561eb749ca5f68d3', // UQAjoW7nz14_fx7yrJG_HYYB_HEt4kRsyZxWHrdJyl9o01zo (v4R2)
    '0:a09d232455ae96c0b1fa47662321de238a21a56e3d585140c17ab1360d370110', // EQCgnSMkVa6WwLH6R2YjId4jiiGlbj1YUUDBerE2DTcBECfZ (v5R1)
    '0:4455fc276bea49cce9de8a170380740335ea82b4af87408a33c0c584a62b01fd', // UQBEVfwna-pJzOneihcDgHQDNeqCtK-HQIozwMWEpisB_aeU (v3R2)
    '0:cba6c1403c620527bad0331ca1d087d90f1c38bb6b6bff6d8d638848fdc8f2b8', // UQDLpsFAPGIFJ7rQMxyh0IfZDxw4u2tr_22NY4hI_cjyuLhP (v4R2)
    '0:f73c65093fef4ff465b055e20eed0e0489e7cf27ade628f1375a60d3b0d8b297', // EQD3PGUJP-9P9GWwVeIO7Q4EiefPJ63mKPE3WmDTsNiyl6J8 (v5R1)
    '0:10e83139ab5a7c4640cea9001467751a0a7b87ee5f1c071b2743f8016c499232', // UQAQ6DE5q1p8RkDOqQAUZ3UaCnuH7l8cBxsnQ_gBbEmSMgiI (v3R2)
    '0:3f156cca205cb45dcf9ee342c12e41da38b11b0e41fe826a75d0d8bc924d7a6f', // UQA_FWzKIFy0Xc-e40LBLkHaOLEbDkH-gmp10Ni8kk16bzxl (v4R2)
    '0:d3e6938302995b0f106a9b36e908cd03e8b58d9453da2ac134cbd4ade0e99565', // EQDT5pODAplbDxBqmzbpCM0D6LWNlFPaKsE0y9St4OmVZaOC (v5R1)
    '0:4d5407ed99b7c5c95ac6cfaad2f981c6647a76a958ff2a193296463b243233cc', // UQBNVAftmbfFyVrGz6rS-YHGZHp2qVj_KhkylkY7JDIzzGr0 (v3R2)
    '0:7ab93b88e386f1773a8fb2c79bd1c257d33200083cc50420c4fcd19686121ebe', // UQB6uTuI44bxdzqPsseb0cJX0zIACDzFBCDE_NGWhhIevpQX (v4R2)
    '0:39343d091fb652ce1d00076c95b4ab5c9b8a7992435fd72ad9925d21109ba3af', // EQA5ND0JH7ZSzh0AB2yVtKtcm4p5kkNf1yrZkl0hEJujr--I (v5R1)
    '0:d00e899f174b60334e55c7b8b66426c2894a557be4e3663e2248194979681d1e', // UQDQDomfF0tgM05Vx7i2ZCbCiUpVe-TjZj4iSBlJeWgdHltm (v3R2)
    '0:250f586f40138a3b11124e217f6fbafa2575dfee080ecda07d469158aed52626', // UQAlD1hvQBOKOxESTiF_b7r6JXXf7ggOzaB9RpFYrtUmJpcB (v4R2)
    '0:2cdcf26aaea210f47e460bb64b7bdd5a353a2dff2ac8392ee2a1705f7f827e75', // EQAs3PJqrqIQ9H5GC7ZLe91aNTot_yrIOS7ioXBff4J-dRTM (v5R1)
    '0:f21bd8d749d494a7de1d88eb32bf3e41a5ce8c5f6f16d92685f2b828587197bf', // UQDyG9jXSdSUp94diOsyvz5Bpc6MX28W2SaF8rgoWHGXv1d5 (v3R2)
    '0:1524100f547968f3d976153cd91f517dd3d1b4b23c346b6b0050c6550bb1c77e', // UQAVJBAPVHlo89l2FTzZH1F909G0sjw0a2sAUMZVC7HHfjen (v4R2)
    '0:24b9595db7574fc0f641ab06142f87eaa8c8a7e8b72240f4870cab68740c6445', // EQAkuVldt1dPwPZBqwYUL4fqqMin6LciQPSHDKtodAxkRXsd (v5R1)
    '0:dabd7e352f815f0bcbe9d74c95fddbf8680d5c07a784941b1b0750f7198fd970', // UQDavX41L4FfC8vp10yV_dv4aA1cB6eElBsbB1D3GY_ZcCdO (v3R2)
    '0:5fcf5c84514b264d55a7412996d8a8476706279dd1a552ed1f0d378d4c8b90b1', // UQBfz1yEUUsmTVWnQSmW2KhHZwYnndGlUu0fDTeNTIuQsdKG (v4R2)
    '0:f1ea7629979745005a3317ce5d04251a815778f6e7ab35999be3fa998e7abc0d', // EQDx6nYpl5dFAFozF85dBCUagVd49uerNZmb4_qZjnq8DZpX (v5R1)
    '0:d161b25bc7b42dcc183a73594eecc470c5ecbe6b9a6d8d50321978aeb0e520fa', // UQDRYbJbx7QtzBg6c1lO7MRwxey-a5ptjVAyGXiusOUg-nMz (v3R2)
    '0:70d1920174231487eabe38a5056f76f3de571de27930d6bfb9e09ab42ac6138c', // UQBw0ZIBdCMUh-q-OKUFb3bz3lcd4nkw1r-54Jq0KsYTjD4F (v4R2)
    '0:9c07b2b636a5ff16bd02b8a42be9150e818863840a108af29e08aa36afab66a4', // EQCcB7K2NqX_Fr0CuKQr6RUOgYhjhAoQivKeCKo2r6tmpEw6 (v5R1)
    '0:63f4c1fb665b88bd4c332f22c5c766f0787e59afaa809028fd84e75db82bff94', // UQBj9MH7ZluIvUwzLyLFx2bweH5Zr6qAkCj9hOdduCv_lGWc (v3R2)
  ],
};

// ─────────── ۶) کامنت‌های انسانی ───────────
//  ترکیب (مقصد × کامنت × فاصلهٔ نامرئی) در هر انفجار یکتاست → BOC یکتا.
const COMMENTS = {
  enabled: true,
  //  style: 'numeric' ⇒ هر BOC یک عدد تصادفی (۶–۹ رقم) مثل کدهای قدیمیِ خودت؛
  //         'words'   ⇒ عبارت انسانی («coffee 3»).
  //  numeric هم یکتاست (Set چرخشی) و هم کوچک‌تر ⇒ BOC کوتاه‌تر و ارسال سریع‌تر.
  style: 'numeric',
  digits: 8,
  prefix: '',        // مثلاً 'tx-' اگر خواستی
  phrases: [
    'coffee', 'lunch', 'rent', 'taxi', 'ticket', 'invoice', 'gift', 'loan', 'books',
    'gas', 'tip', 'fee', 'cash', 'dinner', 'movie', 'gym', 'phone', 'internet',
    'water', 'power', 'grocery', 'pizza', 'snacks', 'tea', 'meds', 'clinic',
    'school', 'course', 'album', 'game', 'app', 'subscription', 'domain', 'hosting',
    'tools', 'parts', 'repair', 'delivery', 'shipping', 'postage', 'storage',
    'backup', 'license', 'deposit', 'topup', 'swap', 'refund', 'bonus', 'salary',
    'advance', 'payment', 'share', 'order', 'service', 'support', 'charity',
  ],
  variants: 8,
  saltSpaces: 4,
};

// ─────────── ۷) کلیدهای TONAPI (انفجار) ───────────
//  سقف واقعی بدون-429 اندازه‌گیری‌شده با پروب ۳ ثانیه‌ای (2026-12-02)؛ T2 مرده حذف شد.
const TONAPI_KEYS = [
  { id: 'T1', key: 'AGVJMMLBN7WBVJQAAAACKFQXPJJM6R6DWEJZOR6LLYJNPIDGNKUTEK5HK27CHM3TJYBZ45A', caps: { mainnet: 2, testnet: 2 } },
  { id: 'T3', key: 'AF3QF44OIP35A7QAAAAAGNP2CXWO2WSKC2LI6ZHRQJNSKGQYCKYNZ3IABIBZXQEB6LIUBHA', caps: { mainnet: 20, testnet: 16 } },
  { id: 'T4', key: 'AFPJTKEBPOX3AIYAAAAKA2HWOTRNJP5MUCV5DMDCZAAOCPSAYEYS3CILNQVLF2HWKED6USY', caps: { mainnet: 9, testnet: 7 } },
  { id: 'T5', key: 'AHUR2JTYFB2QOAQAAAAJ3BDDFUNRAV4GVBOLXDCJFDHPYIJIJX5SPC4WQFJ2J3S4VTHJPLA', caps: { mainnet: 17, testnet: 14 } },
  { id: 'T6', key: 'AF77F5JNEUSNXPQAAAAMDXXG7RBQ3IRP6PC2HTHL4KYRWMZYOUQGDEKYFDKBETZ6FDVZJBI', caps: { mainnet: 20, testnet: 16 } },
  { id: 'T7', key: 'AFIANKIP6C53LFAAAAAIMJS6RRPXKZLDKNVROJ3RMTD2NYD5L2VG6SZO23IQF46T4BET6TQ', caps: { mainnet: 2, testnet: 2 } },
];

// ─────────── ۷ب) کلیدهای Toncenter (انفجار) ───────────
//  مین‌نت: هر ۳۲ کلید تا 2rps سالم (تخصیص 1rps × ۳۰ کلید)؛ تست‌نت: فقط ۵ کلید C02/C25/C29/C30/C32.
const TONCENTER_KEYS = [
  { id: 'C01', key: '9c9b08b334f8f5f107253898671c04cebbeb8900c723e31ccd7930b66a82b104', net: 'mainnet', caps: { mainnet: 1 } },
  { id: 'C02', key: '972356a3c1df67ee22ad9e8f22d47c54d5aa910b1728302e07bda0d479563cfd', net: 'both', caps: { mainnet: 1, testnet: 6 } },
  { id: 'C03', key: 'cbcbd2fbb083ec309f039174ceaa896bab7336fecb9653bead41d33546b1b2df', net: 'mainnet', caps: { mainnet: 1 } },
  { id: 'C04', key: 'd5f41006242400287d96b766dc9f1f1a38bd74d5b654daeea61b69747e769c19', net: 'mainnet', caps: { mainnet: 1 } },
  { id: 'C05', key: '1f2557525f308c0273d76f8d52c7ebf9551604683db3aaa2a83d6a63e9425107', net: 'mainnet', caps: { mainnet: 1 } },
  { id: 'C06', key: 'bc05a2d8c2065f445a82bd06297ea3b95d093eaeda0d08ec1b0adddabf27ac09', net: 'mainnet', caps: { mainnet: 1 } },
  { id: 'C07', key: '945b74b8db73307eee248d39228a0c066b54a89da26cef20320dd215090a9989', net: 'mainnet', caps: { mainnet: 1 } },
  { id: 'C08', key: '754a8259af8ad0453e961e3d3696a39f5d1074a38f7fc6d4bee4b6e959feda90', net: 'mainnet', caps: { mainnet: 1 } },
  { id: 'C09', key: '915e115cbca17dbd0443a3356ca95b9a5ad48683e0f1bce94cc5717e0de1c0cc', net: 'mainnet', caps: { mainnet: 1 } },
  { id: 'C10', key: 'ea12ab635c52a4215812fbb4de561a226de6bb3ecc871642d9960df89ea9cf7a', net: 'mainnet', caps: { mainnet: 1 } },
  { id: 'C11', key: '487ca1be84830bed37c2975eec5d91c2a1b93fd2d0597766070168715cb5775d', net: 'mainnet', caps: { mainnet: 1 } },
  { id: 'C12', key: 'e813b1edca7b6bbdb4c6759da4d39d4954894f10c58d8a0ca48d331a127c2c38', net: 'mainnet', caps: { mainnet: 1 } },
  { id: 'C13', key: '6517952994eb70c0bd08f4c1514a77ee44a16da642fd2e231974bdb13ca3abd3', net: 'mainnet', caps: { mainnet: 1 } },
  { id: 'C14', key: '5e9bd3a2016b72384f882051075e66586b49c7a8a21d018c83bd3b6e399a51a9', net: 'mainnet', caps: { mainnet: 1 } },
  { id: 'C15', key: '68296e9e63e6230e3ded80c15009209f8f52102b6d538ff9087f9ddda6106622', net: 'mainnet', caps: { mainnet: 1 } },
  { id: 'C16', key: 'a66f3ab0ddc2fa1b1cac0c7d4209f651e3171dae9ecd280aa4bbe86412ef4aef', net: 'mainnet', caps: { mainnet: 1 } },
  { id: 'C17', key: 'e5b877ea83b99f1ac12e141b5ea21bd23b8254ef3117baaa46bd6448d458c503', net: 'mainnet', caps: { mainnet: 1 } },
  { id: 'C18', key: '7656c99196b24dcb6020bd80581e34009e22db4db387ad81c79956d23e2044c7', net: 'mainnet', caps: { mainnet: 1 } },
  { id: 'C19', key: '7c19443a483ccf663346d09e389ff5c0e95d4ff59a0ef4ee8fb3b424e7134eb4', net: 'mainnet', caps: { mainnet: 1 } },
  { id: 'C20', key: 'f4123d93826fc7a61f5f77b2c5fb81e25d2471f99a3fc46ac85e8c54034a5312', net: 'mainnet', caps: { mainnet: 1 } },
  { id: 'C21', key: '2dc073a296b9e871d9c4e27e6650d2b1e9ab1e24bcd89a12d0d45407355e8263', net: 'mainnet', caps: { mainnet: 1 } },
  { id: 'C22', key: 'e739100d210c93f8948b801b44e3ef7c505c9064d9ff515752ffc60343385f2a', net: 'mainnet', caps: { mainnet: 1 } },
  { id: 'C23', key: 'af4337cf1716a771f180eb3c181cf067a68319e90e29848bb226079f8467af7c', net: 'mainnet', caps: { mainnet: 1 } },
  { id: 'C24', key: 'f5439c18441ad801d4c29ab61339871ee2222039529bf366d1d9de33259d79c4', net: 'mainnet', caps: { mainnet: 1 } },
  { id: 'C25', key: '5938d93c6a12fafa78856523038730508b7ea3331cfff8b6ecf482658846f246', net: 'both', caps: { mainnet: 1, testnet: 6 } },
  { id: 'C26', key: 'fae09ce95a12bc6537218e4cb325690b00192d9831652fe2ecbbc079fdec5972', net: 'mainnet', caps: { mainnet: 1 } },
  { id: 'C27', key: 'cf5306cc303a1eed64dd22cd3c45dddaf88e464d4ee43b8011c3f236a542184a', net: 'mainnet', caps: { mainnet: 1 } },
  { id: 'C28', key: '1fdc981f5c845f31817241d08899430f43ed27f987e75124c71a9a96fbf56b89', net: 'mainnet', caps: { mainnet: 1 } },
  { id: 'C29', key: '99d32f5920189542f1e887df1fab0645ba2dd11115ef04f402ad8bc9ed3ed0fa', net: 'both', caps: { mainnet: 1, testnet: 6 } },
  { id: 'C30', key: '503af517296765c3f1729fcb301b063a00650a50a881eeaddb6307d5d45e21aa', net: 'both', caps: { mainnet: 1, testnet: 6 } },
  { id: 'C31', key: 'e209f4609229c7df2ad4ffb341ce19d32b5c1b3d8316bc041ecdbc1f92f93354', net: 'mainnet', caps: { mainnet: 1 } },
  { id: 'C32', key: '7ab16d3fa6072b2eb2c926efac319874e3366c3e4771f33d2505831303de6d9c', net: 'both', caps: { mainnet: 1, testnet: 6 } },
];

// ─────────── ۸) کلیدهای WebSocket (گوش‌دادن) — با پشتیبان خودکار ───────────
const TONAPI_WS_KEYS = [
  'AF3QF44OIP35A7QAAAAAGNP2CXWO2WSKC2LI6ZHRQJNSKGQYCKYNZ3IABIBZXQEB6LIUBHA',
  'AGVJMMLBN7WBVJQAAAACKFQXPJJM6R6DWEJZOR6LLYJNPIDGNKUTEK5HK27CHM3TJYBZ45A',
  'AFIANKIP6C53LFAAAAAIMJS6RRPXKZLDKNVROJ3RMTD2NYD5L2VG6SZO23IQF46T4BET6TQ',
];
const TONCENTER_WS_KEYS = [
  'ff77cbab5eab75183fc7568042000b8b834d3add5161e47001642651e653efb4',
  '503af517296765c3f1729fcb301b063a00650a50a881eeaddb6307d5d45e21aa',
  '972356a3c1df67ee22ad9e8f22d47c54d5aa910b1728302e07bda0d479563cfd',
  '5938d93c6a12fafa78856523038730508b7ea3331cfff8b6ecf482658846f246',
  '99d32f5920189542f1e887df1fab0645ba2dd11115ef04f402ad8bc9ed3ed0fa',
  '7ab16d3fa6072b2eb2c926efac319874e3366c3e4771f33d2505831303de6d9c',
];

// ─────────── ۹) انفجار: ۷۰ TONAPI + ۳۰ Toncenter در ثانیه، ۳ ثانیه ───────────
const BURST = {
  TA_RPS: 70,
  TC_RPS: 30,
  MS: 3000,
  //  ۱۶۲ = ۱۲۸ (کل موجودی) + ۳۲ (نابودیِ حساب صفرشده) + ۲ (نادیده‌گرفتن خطای فاز اکشن).
  //  بیت ۲ از کدهای قدیمیِ خودت گرفته شد: تراکنش حتی اگر مقصد پیام را نپذیرد موفق است،
  //  پس برداشت در هیچ حالتی «برنمی‌گردد». برای برگشتن به رفتار قبلی: 160.
  sendMode: 162,
  //  فرانت‌لود (خواستهٔ کاربر: «۱۰۰ درخواست در همان چند میلی‌ثانیهٔ اول»):
  //    frontloadFrac: چه کسری از سهمِ همان ثانیه بی‌درنگ (بدون فاصله) ارسال شود.
  //                   ۱ = همه در همان تیک (سریع‌ترین) — ۰٫۵ = نیمی فوری، نیمی پخش‌شده.
  //    spreadMs:      پنجرهٔ پخش «بقیه» (میلی‌ثانیه). ۰ = همه فوری.
  //  فرماندار هم‌زمان سقف «در ثانیه»ی هر کلید را رعایت می‌کند ⇒ این تنظیم ۴۲۹ نمی‌سازد،
  //  فقط ترتیب زمانی را عوض می‌کند. اگر provider به رگبار حساس بود، spreadMs را ۲۰۰–۳۰۰ بگذار.
  frontloadFrac: 0.5,
  spreadMs: 120,
  //  maxSockets: سقف اتصال keep-alive به هر provider. اندازه‌گیری محلی: با سقف بالا و
  //  سوکت سرد، ۱۰۰ درخواست هم‌زمان ~۱۰۰ handshake می‌سازد و پیام اول را تا ~۱۰۰ms عقب
  //  می‌اندازد. با ۳۲ سوکتِ گرم، پیام اول در ~۱ms می‌رود و بقیه روی همان سوکت‌ها صف می‌شوند.
  maxSockets: 32,
  abortAllState: { enabled: true, afterN: 30 },
};

// ─────────── ۱۰) پایداری و تحمل خطا ───────────
const STABILITY = {
  REFIRE: { max: 3, dustTon: 0.005, delayMs: 300 },
  //  tcMaxAddrs: سقف آدرس در هر subscribe استریمینگ Toncenter. provider: ۱۰۰
  //  (خطای واقعی: «address limit exceeded: current 0 + new 111 > max 100»).
  //  کد آدرس‌ها را خودش بخش‌بندی می‌کند و روی کلیدهای Toncenter می‌چرخاند؛
  //  اگر سقف کمتر باشد، خودش نصف می‌کند و دوباره وصل می‌شود.
  //  pollBatch/pollSpacingMs: پولینگ پشتیبان (وقتی WS قطع است) هر بار فقط «برشی» از آدرس‌ها
  //  را با فاصله می‌فرستد — با ۱۱۴ آدرس، ۱۱۴ درخواست پشت‌سرهم = 429 فوری.
  LISTEN: { pollFallbackMs: 3000, pollBatch: 12, pollSpacingMs: 60, echoGuardMs: 4000, dedupMs: 800, tcMaxAddrs: 100 },
  OUTCOME: { maxMs: 20000, everyMs: 400 },
  KEY_COOLDOWN_MS: 1100,
  //  activeMs: بازسازی کامل استخر BOC اکانت فعال (باید < ۶۰۰ ثانیه بماند).
  //            روی سرور کم‌منبع (Railway/۱ هسته) با ۷۴ استخر، ۴۰۰۰۰ ≈ ۵ هسته؛ ۴۸۰۰۰۰ ≈ ۰.۴
  //  seqnoRecheckMs: بازخوانی seqno هر ۵۵ ثانیه (سقف سخت ۶۰٬۰۰۰) — اگر عوض شده باشد
  //            استخر خودکار بازسازی می‌شود (۱ درخواست در دقیقه به‌ازای هر استخر)
  //  ۱۱۱ استخر BOC (۳۷ ولت × ۳ نسخه) × ۳۴۰ BOC: یک دور کامل ≈ ۲۶۰ ثانیه CPU.
  //  با activeMs=40000 این می‌شود ~۶.۵ هسته (روی Railway غیرممکن)؛ با 480000 ≈ ۰.۵۵ هسته
  //  و همچنان کمتر از اعتبار ۶۰۰ ثانیه‌ای پیام‌های استخر.
  //  nativeSign: امضای ed25519 با OpenSSL به‌جای tweetnacl (اندازه‌گیری: ۵٫۶ms → ۰٫۰۳ms).
  //            بدون آن پر کردن ۱۱۱ استخر ~۳۵ دقیقه CPU می‌برد ⇒ هیچ استخری ready نمی‌شد.
  //            خودش با tweetnacl مقایسه می‌شود؛ اگر یکی نبود، خودکار غیرفعال می‌شود.
  //  maxPerPool: سقف BOC هر استخر (با امضای بومی ۳۴۰ در چند ثانیه پر می‌شود).
  //  seqnoRecheckMs: فقط «تورِ اطمینان» است — قانون اصلی: seqno یک‌بار در استارت و
  //  بعد از آن فقط با رویداد (تراکنش دیده‌شده/state/ok). ۵۵ ثانیه یعنی ۱۱۴ استخر × ۱/۵۵s ≈ ۲
  //  درخواست در ثانیه؛ با ۵ دقیقه می‌شود ۰٫۴ و با جیتر هم‌زمان نمی‌شوند.
  //  پیش‌گرم سوکت: GET سبک روی TONAPI (نه POST بدنهٔ خالی روی مسیر ارسال ⇒ خطای «boc» حذف می‌شود)
  WARM: { taPath: '/v2/status', tc: false, everyMs: 20000, sockets: 4, bootSockets: 16 },
  POOL: { margin: 40, activeMs: 480000, seqnoRecheckMs: 300000, bootJitterMs: 20000, nativeSign: true, maxPerPool: 340 },
  HEALTH: { statusFileSec: 2, heartbeatSec: 30, wsDeadWarnSec: 45 },
  ALERTS: {
    enabled: false,
    tgToken: '',
    tgChatId: '',
    onWin: false,
    onRefire: true,
    onFatal: true,
    onWsDead: true,
  },
};

// ─────────── ۱۱) پنل وضعیت (پروسهٔ جدا؛ فقط فایل‌خوان؛ صفر اثر روی مسیر داغ) ───────────
//  اجرا: npm run panel   →  http://127.0.0.1:8787  (از راه دور: SSH tunnel)
//  روی Railway/هر PaaS: پورت از env PORT می‌آید و پنل همان‌جا گوش می‌دهد.
//  ─────────── سیاست کلیدها (خواستهٔ صریح کاربر) ───────────
//  • TONAPI گران و کمیاب است ⇒ فقط «ارسال BOC» (مسیر شلیک و ابزارهای ارسال).
//  • همهٔ کارهای عادی (seqno، موجودی، جتونی، NFT، پنل، چک‌ها) ⇒ Toncenter.
//  • انتخاب کلید تصادفی است و سقف هر کلید (caps) با «کیسهٔ توکن» اجرا می‌شود؛
//      این‌طور چند سرور/چند نسخه که هم‌زمان اجرا می‌شوند بار را بین کلیدها پخش می‌کنند.
//  • caps بولین نیست: همان عددهای config سقف «درخواست بر ثانیه» هر کلید است.
//  ─────────── بات تلگرام هر نمونه (اختیاری) ───────────
//  توکن/چت را در «متغیرهای محیطی» بگذار، نه در گیت:
//    TG_BOT_TOKEN=123456:ABC…   TG_CHAT_ID=123456789   SNIPER_INSTANCE=railway-eu-1
//    TG_POLL=1  → دستورهای دوطرفه (/status /pause /resume /report) فعال می‌شود
const TG = {
  botToken: process.env.TG_BOT_TOKEN || '',
  chatId: process.env.TG_CHAT_ID || '',
  instanceId: process.env.SNIPER_INSTANCE || '',
  pollCommands: process.env.TG_POLL === '1',
  enabled: process.env.SNIPER_TG !== '0',
};

const KEY_POLICY = {
  allowTaReads: false,   // خواندن با TONAPI ممنوع (فقط ارسال)
  readRps: 5,            // سقف کلی خواندن (درخواست بر ثانیه) — فارغ از تعداد کلیدها
  readRpsBurst: 3,       // صبر/عبور اضطراری سبد خواندن (ثانیه)
};

const PANEL = {
  host: '0.0.0.0',
  port: Number(process.env.PANEL_PORT || process.env.PORT || 8899),
  token: process.env.PANEL_TOKEN || 'd0cb93ac0329d04c8fc72610',
  ctlToken: process.env.CTL_TOKEN || '',      // توکن کنترل از راه دور (بات ناوگان) — اختیاری
  balanceRefreshSec: 86400, balanceSlices: 4, balanceKeys: [],
};


// ─────────── ۱۱ب) برداشت دستی توکن (جتون) و NFT از پنل ───────────
//  sendKeys: شناسهٔ کلیدهای TONAPI «سقف‌بالا» برای ارسال برداشت توکن (خالی = همهٔ کلیدها)
//  فعلاً غیرفعال: با enabled=false هیچ مأموریت/درخواست/BOC جتونی ساخته نمی‌شود
//  (کد کامل سر جایش است؛ فقط این کلید را true کن)
const WITHDRAW = {
  enabled: false,
  poolSize: 10,
  sendGapMs: 80,
  sendKeys: [],
  forwardTon: '0.0001',
  valueTon: '0.05',
  minGasTon: 0.02,
  fireImmediatelyIfGas: true,
  checkDelayMs: 50000,
  rebuildMs: 40000,
  maxAttempts: 15,
};

// ─────────── ۱۲) endpointها ───────────
const ENDPOINTS = {
  mainnet: {
    tonapiSend: 'https://tonapi.io/v2/blockchain/message',
    tonapiWS: 'wss://tonapi.io/v2/websocket',
    tonapiRest: 'https://tonapi.io/v2',
    toncenterRPC: 'https://toncenter.com/api/v2/jsonRPC',
    toncenterWS: 'wss://toncenter.com/api/streaming/v2/ws',
  },
  testnet: {
    tonapiSend: 'https://testnet.tonapi.io/v2/blockchain/message',
    tonapiWS: null,
    tonapiRest: 'https://testnet.tonapi.io/v2',
    toncenterRPC: 'https://testnet.toncenter.com/api/v2/jsonRPC',
    toncenterWS: 'wss://testnet.toncenter.com/api/streaming/v2/ws',
  },
};

module.exports = {
  MODE, NETWORK, ALL_VERSIONS, WATCHED,
  WALLETS_24, WALLETS_12,
  TREASURY, DEST, COMMENTS,
  TONAPI_KEYS, TONCENTER_KEYS, TONAPI_WS_KEYS, TONCENTER_WS_KEYS,
  BURST, STABILITY, PANEL, WITHDRAW, ENDPOINTS, KEY_POLICY, TG,
  //  امکان جایگزینی endpoint با env (فقط برای تست محلی/سنجش نرخ؛ در پروداکشن لازم نیست):
  //    SNIPER_TONAPI_SEND=http://127.0.0.1:9000/ta  SNIPER_TONCENTER_RPC=...
  endpoints: {
    ...ENDPOINTS[NETWORK],
    ...(process.env.SNIPER_TONAPI_SEND ? { tonapiSend: process.env.SNIPER_TONAPI_SEND } : {}),
    ...(process.env.SNIPER_TONCENTER_RPC ? { toncenterRPC: process.env.SNIPER_TONCENTER_RPC } : {}),
  },
  WALLETS: [
    ...WALLETS_24.map((w) => ({ ...w, words: 24, listen: w.listen || ALL_VERSIONS, fire: (w.fire === undefined ? ALL_VERSIONS : w.fire) })),
    ...WALLETS_12.map((w) => ({ ...w, words: 12, listen: w.listen || ALL_VERSIONS, fire: (w.fire === undefined ? ALL_VERSIONS : w.fire) })),
  ],
};
