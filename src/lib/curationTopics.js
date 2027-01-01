/**
 * What the studio engine knows about every topic of the approved worlds list (design-front src/studio/worlds.ts):
 * words sellers use for the motif, the ages and audiences it suits, colour families of the site, and a working name
 * in both languages. Names are proposals only: the studio approves or changes them.
 * Row: world > topic | motif words | ages (0 = 0-2, 1 = 3-5, 2 = 6-10, 3 = 11-17) | audiences | colour scales | he | en
 */
const SCALE = { n: 'warm-natural', b: 'calming-blues', g: 'fresh-greens', e: 'elegant-grays', c: 'happy-colorful', p: 'soft-pinks', y: 'sunny-yellows' }
const GENDER = { b: 'boy', g: 'girl', u: 'unisex' }
export const AGES = ['0-2', '3-5', '6-10', '11-17']

const ROWS = `
> עולם החיות
חיות יער|woodland,forest animal,deer,fox|01|gbu|ngp|לחישות היער|Woodland Whispers
ספארי|safari,jungle animal,giraffe,elephant|012|bgu|nyg|שביל הג׳ירפות|Gentle Savanna
חיות ים|sea animal,ocean animal,whale,turtle|012|bgu|bn|חברים מתחת לגלים|Under the Waves
ציפורים|bird,swallow|012|gu|gpn|שיר הציפורים|Songbird Nest
חיות משק|farm animal,cow,sheep,lamb|01|bgu|nyg|בוקר בחווה|Little Farmhouse
דינוזאורים|dinosaur,dino|12|bgu|gnc|עמק הדינוזאורים|Dino Valley
חיות קוטב|polar bear,penguin,arctic|01|bgu|be|חלום לבן|Polar Dream
פרפרים וחרקים|butterfly,ladybug,dragonfly|012|gu|pgy|כנפיים של אור|Flutter Garden
סוסים ופוני|horse,pony|123|gbu|npe|רוח חופשית|Wild Mane
חיות הרים|mountain animal,bear,wolf|012|bu|neg|פסגות ודובים|Bear Mountain
חתולים וכלבים|cat,puppy,dog|12|gbu|ncp|כפות רכות|Paws and Cuddles
ארנבים ואחו|bunny,rabbit,meadow|01|gu|pgn|ארנבת באחו|Bunny Meadow
> ים, חוף ומים
חוף וצדפים|seashell,shell,beach|0123|gu|nbp|צדפים של בוקר|Seashell Morning
חוף ים תיכוני|mediterranean,coastal|23|gbu|bn|רוח ים תיכונית|Mediterranean Breeze
גלישה וגלים|surf,surfboard,wave|23|bgu|bn|לרכוב על הגל|Salt and Surf
עולם תת־ימי|underwater,ocean,coral,fish|012|bgu|bg|שונית החלומות|Coral Secret
לווייתנים ודולפינים|whale,dolphin|01|bgu|be|שיר הלווייתן|Whale Lullaby
סירות ומפרשים|sailboat,boat,nautical|012|bu|bn|מפרש קטן|Little Sails
אי טרופי|tropical,palm,monstera|23|gbu|gyc|אי של קיץ|Palm Island
מגדלור וחופים|lighthouse,nautical|12|bu|bne|אור על החוף|Lighthouse Shore
> טבע ופריחה
גן חלומי|flower,floral garden,peony|012|gu|pgn|הגן הסודי שלי|Secret Garden
פרחי בר|wildflower,floral,daisy|0123|gu|ypn|שדה פרחי בר|Wildflower Field
עלים ובוטניקה|botanical,leaf,eucalyptus|0123|gbu|gn|עלים ברוח|Botanical Calm
הרים ויערות|mountain,forest,pine|0123|bu|gne|בין ההרים|Mountain Pines
אחו כפרי|meadow,wildflower,country|012|gu|gyn|אחו של שמש|Country Meadow
גן יפני|cherry blossom,japanese,sakura|23|gu|pen|פריחת הדובדבן|Sakura Garden
צמחי מדבר|cactus,desert|123|gbu|ngc|פריחת המדבר|Desert Bloom
פירות וקיץ|fruit,lemon,strawberry|012|gu|ycp|לימון ותות|Lemon and Berry
עונות השנה|tree,leaf,season|012|bgu|nyg|ארבע עונות|Four Seasons
חממה בוטנית|botanical,fern,greenhouse|23|gu|gn|חממה קטנה|The Glasshouse
> שמיים וחלל
כוכבים וירח|star,moon|0123|gbu|bnp|לילה של כוכבים|Moonlit Stars
חלל|space,planet,rocket|123|bgu|bec|מסע בין כוכבים|Beyond Orbit
עננים וקשתות|cloud,rainbow|01|gbu|cpb|מעל העננים|Over the Clouds
מערכת השמש|solar system,planet|12|bgu|bcy|סביב השמש|Around the Sun
אסטרונאוטים|astronaut,space,rocket|12|bgu|be|אסטרונאוט קטן|Little Astronaut
גלקסיות|galaxy,constellation|23|bgu|be|אבק כוכבים|Stardust
שמי לילה|moon,night sky,constellation|012|bgu|bn|לילה טוב ירח|Goodnight Sky
שקיעות וזריחות|sun,sunrise,sunset|0123|gu|ynp|זריחה ראשונה|First Sunrise
> מסעות והרפתקאות
מסעות בעולם|world map,travel,hot air balloon|0123|bgu|nbc|סביב העולם|Around the World
טיולים בטבע|hiking,mountain,forest|12|bgu|gn|שביל ההרפתקאות|The Hiking Trail
מפות וארצות|world map,map|123|bgu|nb|מפת החלומות|Map of Dreams
קמפינג|camping,tent,forest|12|bgu|gn|לילה באוהל|Campfire Nights
הרים ופסגות|mountain,peak|0123|bu|eng|עד הפסגה|To the Summit
ג׳ונגל והרפתקאות|jungle,tropical animal,monkey|012|bgu|gny|קריאת הג׳ונגל|Jungle Call
ערים בעולם|city,skyline|23|bgu|en|ערים של אור|City Lights
ספארי מסע|safari,giraffe,zebra|012|bgu|nyg|מסע בסוואנה|Safari Journey
תעופה|airplane,aviator,hot air balloon|012|bgu|bn|לעוף רחוק|Little Aviator
> תחבורה ומכונות
רכבות|train,locomotive|01|bu|nbc|הרכבת הקטנה|Little Express
כלי רכב|car,truck,vehicle|01|bu|bnc|על הדרך|On the Road
מטוסים|airplane,plane|012|bu|be|כנפיים בשמיים|Sky Wings
סירות|boat,sailboat|012|bu|bn|שיט בנמל|Harbor Days
טרקטורים|tractor,farm truck|01|bu|gny|הטרקטור של השדה|Field Tractor
מכוניות מירוץ|race car,racing|12|bu|ecb|קו הזינוק|Race Day
רובוטים|robot|12|bgu|ecb|ידידי הרובוט|Robot Friends
הנדסה ומכונות|construction,excavator,truck|12|bu|yen|בונים גדול|Little Builders
> עולמות של דמיון
קסם ופיות|fairy,mushroom,magic|012|gu|pgn|יער הפיות|Fairy Hollow
סיפורים|storybook,fairy tale,book|012|gbu|npc|היה היה חלום|Storybook Dreams
טירות ואגדות|castle,princess,fairy tale|12|gbu|pen|טירה בעננים|Castle in the Clouds
גיבורי על מקוריים|superhero,lightning,comic star|12|bgu|cbe|כוח על משלי|My Own Hero
חד־קרן|unicorn|12|gu|pc|חד־קרן בשקט|Gentle Unicorn
ארץ פלאות|wonderland,mushroom,rabbit|12|gu|pgc|בעקבות הארנב|Curious Wonder
דרקונים|dragon|12|bgu|gce|דרקון טוב לב|Kind Dragon
ממלכות קסומות|castle,crown,kingdom|12|gbu|peb|הממלכה שלי|Little Kingdom
עולם מסתורי|moon,magic,mystic|23|gu|en|ירח ומסתורין|Mystic Moon
> תנועה וספורט
כדורגל|football,soccer|123|bgu|gbe|המגרש שלי|Home Pitch
כדורסל|basketball|123|bgu|enc|מעבר לקשת|Beyond the Arc
טניס|tennis|23|gbu|gnp|משחק ומערכה|Court Club
שחייה|swimming,swimmer,pool|23|gbu|b|מים כחולים|Blue Lane
סקייטבורד|skateboard|23|bgu|ec|על ארבעה גלגלים|Street Deck
ריקוד|dance,dancer|123|gu|pe|צעד ראשון|First Dance
אופניים|bicycle,bike|123|bgu|ngy|רכיבה חופשית|Free Ride
טיפוס|climbing,mountain|23|bgu|ne|אחיזה אחת למעלה|Climb Higher
התעמלות|gymnastics,gymnast|123|gu|pb|באוויר|In the Air
> עולם הבמה והמוזיקה
בלט|ballet,ballerina|123|gu|pn|נעליים של סאטן|Satin Steps
תיאטרון|theater,stage|23|gbu|en|המסך עולה|Curtain Up
מחול|dance,ballerina|23|gu|pe|תנועה ורוח|In Motion
מוזיקה קלאסית|music note,piano,violin|123|gbu|ne|סונטה שקטה|Soft Sonata
רוק וגיטרות|guitar,rock music|23|bgu|en|שישה מיתרים|Six Strings
סטודיו מוזיקה|music,vinyl,microphone|3|bgu|en|חדר ההקלטות|Studio Session
קולנוע|movie,cinema,film|23|bgu|en|סרט של לילה|Movie Night
במה והופעה|stage,microphone,music|23|gbu|ep|אור על הבמה|Center Stage
> אמנות ויצירה
ציור וצבע|watercolor,paint art,abstract|123|gbu|cyp|כתם של צבע|Splash of Colour
סטודיו אמן|abstract art,line art|23|gbu|ne|הסטודיו שלי|The Atelier
קולאז׳|collage,abstract shape|23|gbu|cn|גזור ושמור|Cut and Keep
קרמיקה|ceramic,pottery|23|gu|n|חומר ביד|Clay and Calm
צילום|camera,photography|23|gbu|en|רגע אחד|One Frame
עיצוב גרפי|geometric,typography|23|bgu|ec|קו וצורה|Line and Form
איור|illustration,line art|123|gbu|np|דף מאויר|The Sketchbook
טקסטיל ומלאכת יד|macrame,woven,embroidery|0123|gu|np|חוט ומחט|Woven by Hand
אמנות מופשטת|abstract,matisse style shape|23|gbu|nc|צורות חופשיות|Free Shapes
> מדע וגילוי
מאובנים|fossil,dinosaur skeleton|12|bgu|ng|סוד המאובנים|Fossil Hunters
ממציאים|invention,gear,robot|23|bgu|ne|המעבדה של הממציא|The Inventor
מעבדה ומדע|science,chemistry|23|bgu|be|ניסוי ראשון|First Experiment
רובוטיקה|robot,circuit|23|bgu|eb|קוד ותנועה|Code and Motion
מתמטיקה וצורות|geometric,number|123|bgu|ec|צורות וחשיבה|Shapes and Numbers
גיאולוגיה וקריסטלים|crystal,mineral,agate|23|gu|pen|אבן וקריסטל|Crystal Cave
טכנולוגיה|gaming,technology,neon|3|bgu|eb|מצב לילה|Night Mode
> ספרים וסיפורים
ספריית חלומות|book,library,reading|123|gbu|ng|ספריית החלומות|The Dream Library
סיפורי יער|woodland,storybook,fox|01|gbu|ngy|סיפור מהיער|Tales from the Forest
אגדות לפני השינה|moon,bedtime,star|01|gbu|bnp|עוד סיפור אחד|One More Story
ספרות והרפתקאות|adventure,map,book|23|bgu|ng|פרק חדש|New Chapter
קומיקס מקורי|comic,pop art|23|bgu|cb|בועות דיבור|Speech Bubble
פינת קריאה|reading,book|0123|gbu|ng|הפינה השקטה|The Quiet Nook
> עולמות עירוניים
פריז|paris,eiffel|23|gu|pen|בוקר בפריז|Paris Morning
ניו יורק|new york,skyline|3|bgu|en|קצב העיר|Uptown
לונדון|london,big ben|23|gbu|ebn|תה בלונדון|Tea in London
קופנהגן|scandinavian,hygge,copenhagen|23|gbu|ne|הוגה שלי|Copenhagen Hygge
טוקיו|tokyo,japanese|3|gbu|pe|אורות טוקיו|Tokyo Lights
אדריכלות ועיר|architecture,building line art|3|bgu|en|קווי העיר|City Lines
לופט אורבני|industrial,loft|3|bgu|en|הלופט|The Loft
> תחביבים ולייף סטייל
אופנה|fashion,perfume,fashion sketch|3|g|pn|סטודיו לאופנה|Fashion Atelier
צילום|camera,photography|3|gbu|en|דרך העדשה|Through the Lens
קפה וספרים|coffee,book|3|gbu|n|קפה ופרק|Coffee and Pages
עיצוב ואדריכלות|architecture,bauhaus|3|gbu|en|בית ספר לעיצוב|Design School
משחקי חשיבה|chess,puzzle|23|bgu|en|המהלך הבא|The Next Move
טבע וקיימות|botanical,plant,leaf|23|gbu|gn|שורשים|Rooted
אסתטיקה יפנית|japandi,japanese,wabi sabi|3|gbu|ne|שקט יפני|Quiet Japandi
> עיצוב על־זמני
צורות וטקסטורות|geometric,boho shape,textured|0123|gbu|nc|צורות רכות|Soft Shapes
מינימליזם טבעי|minimalist,natural|0123|gbu|ne|שקט טבעי|Natural Quiet
פשתן ועץ|linen,wood|0123|gbu|ng|פשתן ועץ|Linen and Oak
וינטג׳ רומנטי|vintage floral,romantic,rose|0123|gu|pn|תחרה ושושנים|Lace and Roses
נורדי נקי|nordic,scandinavian|0123|gbu|en|אור נורדי|Nordic Light
מונוכרום|black white,monochrome|023|bgu|e|שחור ולבן|Monochrome Mood
קלאסיקה רכה|classic,bow,stripe|0123|gbu|pbn|קלאסיקה רכה|Soft Classic
קווים מודרניים|stripe,line art,modern|123|bgu|eb|קו נקי|Clean Lines`

export const TOPICS = (() => {
  const out = []
  let world = ''
  for (const line of ROWS.trim().split('\n')) {
    if (line.startsWith('> ')) { world = line.slice(2); continue }
    const [topic, motifs, ages, genders, scales, name, nameEn] = line.split('|')
    out.push({ world, topic, motifs: motifs.split(','), ages: [...ages].map((i) => AGES[i]), genders: [...genders].map((g) => GENDER[g]), scales: [...scales].map((s) => SCALE[s]), name, nameEn })
  }
  return out
})()
export const topicKey = (world, topic) => `${world}/${topic}`

/** The four approved styles: what they are made of, in the words of the studio and in the words of the sellers. */
export const STYLE_RULES = {
  Vintage: { he: 'וינטג׳', lamp: ['floral fabric', 'pleated fabric'], lampHe: 'בד', material: 'rattan', rug: 'vintage', rugHe: 'וינטג׳', curtain: 'floral cotton', materials: ['כותנה', 'ראטן', 'עץ כהה'], walls: ['PD-W01', 'PD-W08'], mood: 'רכות רומנטית עם פרטים שנראים כאילו תמיד היו שם' },
  Nordic: { he: 'נורדי', lamp: ['wooden', 'cotton fabric'], lampHe: 'עץ', material: 'wooden', rug: 'nordic', rugHe: 'נורדי', curtain: 'linen', materials: ['עץ בהיר', 'כותנה', 'פשתן'], walls: ['PD-W04', 'PD-W01'], mood: 'קווים נקיים, אור ועץ בהיר' },
  Country: { he: 'כפרי', lamp: ['rattan', 'linen fabric'], lampHe: 'ראטן', material: 'rattan', rug: 'jute', rugHe: 'יוטה', curtain: 'linen', materials: ['ראטן', 'יוטה', 'פשתן'], walls: ['PD-W01', 'PD-W05'], mood: 'חומרים טבעיים וחום של בית' },
  Contemporary: { he: 'עכשווי', lamp: ['paper', 'modern fabric'], lampHe: 'נייר', material: 'modern', rug: 'geometric', rugHe: 'גאומטרי', curtain: 'solid linen', materials: ['עץ', 'מתכת', 'כותנה'], walls: ['PD-W05', 'PD-W06'], mood: 'צורות מדויקות ומעט צבע במקום הנכון' },
}
export const SCALE_HE = { 'warm-natural': 'חמים טבעיים', 'calming-blues': 'כחולים', 'fresh-greens': 'ירוקים', 'elegant-grays': 'אפורים', 'happy-colorful': 'צבעונית', 'soft-pinks': 'ורודים', 'sunny-yellows': 'צהובים' }

const stylesFor = (t) => {
  const order = /קופנהגן|נורדי|מינימליזם|קוטב/.test(t.topic) ? ['Nordic', 'Country', 'Contemporary'] : /וינטג|גן חלומי|ארנב|פיות|אגדות|פריז|בלט|סיפורים/.test(t.topic) ? ['Vintage', 'Country', 'Nordic']
    : /אורבני|ניו יורק|גרפי|טכנולוגיה|רובוט|מירוץ|סקייט|מונוכרום|קווים|כדור|חלל|גלקס/.test(t.topic) ? ['Contemporary', 'Nordic', 'Vintage'] : ['Nordic', 'Country', 'Vintage']
  return order
}

/** Topics that suit this age and audience, strongest first, for the choice of a world (no AI, no cost). */
export function topicSuggestions({ world = '', age = '', gender = '' } = {}) {
  return TOPICS.filter((t) => !world || t.world === world)
    .map((t) => ({ ...t, fits: (!age || t.ages.includes(age)) && (!gender || gender === 'unisex' || t.genders.includes(gender)) }))
    .sort((a, b) => Number(b.fits) - Number(a.fits))
    .map(({ world: w, topic, fits, ages, name, nameEn }) => ({ world: w, topic, fits, ages, name, nameEn }))
}
/** Three design directions for a topic (or the best-fitting topic when only a world was chosen): style, colour family, materials and wall treatment. */
export function designDirections({ world = '', topic = '', age = '', gender = '' } = {}) {
  let t = topic ? TOPICS.find((x) => x.topic === topic && (!world || x.world === world)) : null
  if (!t && world) {
    const first = topicSuggestions({ world, age, gender })[0]
    t = first ? TOPICS.find((x) => x.topic === first.topic && x.world === first.world) : null
  }
  if (!t) return []
  return stylesFor(t).map((style, i) => {
    const rule = STYLE_RULES[style]
    const scale = t.scales[i % t.scales.length]
    return {
      id: `${topicKey(t.world, t.topic)}/${style}`, topic: t.topic, style, scale, wallLayout: rule.walls[0], materials: rule.materials,
      title: `${t.topic} · ${rule.he}`,
      concept: `${t.topic} בסגנון ${rule.he}: ${rule.mood}. ${rule.materials.join(', ')}, בגוונים ${SCALE_HE[scale]}.`,
      name: i ? '' : t.name, nameEn: i ? '' : t.nameEn,
    }
  })
}
