"""What the training pages are made of: every font and stroke file, with revision, licence and role.

Only sources whose licence allows a commercial product. Nothing of this lies in the repository or in the app: the
fonts draw training pages, the network learns from the pages. `fetch.py` downloads the files into a folder outside
the repository and checks them against the SHA-256 values in `sources.lock.json`.

Families marked `HELD_OUT` never appear in a training page; `measure.py` draws its pages with them.
"""

from __future__ import annotations

GOOGLE_FONTS = {
    "repo": "https://github.com/google/fonts",
    "revision": "ba5b6e57f9ba58c967fbe54dafb5eaa12fcc77c9",
    "license": "OFL-1.1 (folder ofl/) or Apache-2.0 (folder apache/)",
}

# ---------------------------------------------------------------- print

PRINT_CJK = """
notoserifsc notoseriftc notoserifjp notoserifkr notosanssc notosanstc notosansjp notosanskr
lxgwwenkaitc zcoolxiaowei zcoolqingkehuangyou zcoolkuaile cactusclassicalserif chocolateclassicalsans
chironheihk chironsunghk huninn bizudmincho bizudgothic shipporimincho zenoldmincho zenkakugothicnew zenantique
zenmarugothic mplus1p mplusrounded1c kosugi kosugimaru sawarabigothic sawarabimincho kaiseitokumin kaiseiopti
hinamincho ibmplexsansjp ibmplexsanskr nanumgothic nanummyeongjo gowunbatang gowundodum batang gulim gungsuh
wdxllubrifontsc wdxllubrifonttc uoqmunthenkhung yujisyuku yujimai dotgothic16 bpmfzihikaistd bpmfhuninn kiwimaru
shipporiantique
""".split()

PRINT_LATIN = """
tinos arimo cousine carlito caladea ebgaramond librebaskerville crimsontext lora merriweather ptserif ptsans
sourceserif4 sourcesans3 roboto opensans lato montserrat notosans notoserif oldstandardtt stixtwotext stixtwomath librefranklin
ibmplexmono ibmplexsans ibmplexserif inconsolata courierprime spacemono vt323 sharetechmono specialelite cutivemono
bodonimoda playfairdisplay josefinsans oswald anton abrilfatface comicneue andika quicksand nunito varelaround fredoka
baloo2 gelasio cormorantgaramond gentiumbookplus vollkorn alegreya alegreyasans cabin raleway inter worksans dmsans
robotoslab robotomono zillaslab arvo bitter domine cardo spectral newsreader firasans barlow bebasneue titilliumweb
archivonarrow ptsansnarrow robotocondensed overpass asap karla rubik poppins heebo tauri didactgothic imfellenglish
notosansthai notosansdevanagari notonaskharabic notosansarabic notosanshebrew notosansmath notosanssymbols notosanssymbols2
notoemoji
""".split()

# ---------------------------------------------------------------- handwriting
# (looked through one by one: display faces that only have a handwritten name would teach the network to take print)

HAND_CJK = """
longcang liujianmaocao zhimangxing mashanzheng yomogi slacksideone zenkurenaido yuseimagic 
kapakana nanumpenscript nanumbrushscript gaegu himelody gamjaflower eastseadokdo poorstory
""".split()

HAND_LATIN = """
calligraffitti comingsoon craftygirls homemadeapple justanotherhand permanentmarker rocksalt schoolbell sunshiney
walterturncoat allison allura annieuseyourtelescope architectsdaughter badscript beaurivage bilbo birthstone borel
butterflykids caveat caveatbrush cedarvillecursive charmonman comforter coveredbyyourgrace dancingscript
dawningofanewday dekko delicioushandrawn delius engagement estonia explora felipa fuggles fuzzybubbles
giveyouglory gloriahallelujah gochihand grapenuts greatvibes gwendolyn handlee herrvonmuellerhoff hurricane indieflower
ingriddarling inspiration julee justmeagaindownhere kalam kolkerbrush kristi labelleaurore leaguescript licorice
lovedbytheking loversquarrel mansalva marckscript meddon meowscript mervalescript monsieurladoulaise mrbedfort
mrdafoe mrdehaviland mrssaintdelafield msmadi mynerve mysoul neucha nothingyoucoulddo ole ooohbaby
overtherainbow patrickhand petemoss playpensans puppiesplay qwigley qwitchergrypen reeniebeanie rougescript ruthie
sassyfrass sedgwickave sendflowers shadowsintolight shadowsintolighttwo shortstack smooch squarepeg stalemate
sueellenfrancisco swankyandmoomoo thegirlnextdoor vujahdayscript waitingforthesunrise waterfall whisper windsong
zeyada
""".split()

# Those that look like a neat person's letters: upright, apart and even. The writing that is easiest to take for print.
LETTERING = set(
    """
xiaolai yozai-light yozai-regular jason1 jason2 jason4 jason5 jason6 jason7 jason9 zenkurenaido yuseimagic slacksideone
gaegu himelody gamjaflower poorstory
architectsdaughter comingsoon craftygirls schoolbell walterturncoat annieuseyourtelescope coveredbyyourgrace dekko delius
fuzzybubbles gloriahallelujah gochihand grapenuts handlee indieflower kalam mansalva mynerve neucha playpensans shortstack
sueellenfrancisco shadowsintolight shadowsintolighttwo swankyandmoomoo thegirlnextdoor justmeagaindownhere
""".split()
)

# Never in a training page.
HELD_OUT = set(
    """
shipporimincho zenkakugothicnew chironsunghk zcoolxiaowei uoqmunthenkhung nanummyeongjo
gentiumbookplus cabin ptserif robotoslab specialelite librefranklin
yomogi nanumpenscript caveat homemadeapple reeniebeanie nothingyoucoulddo zeyada patrickhand
jason3 jason8 chenyuluoyan-mono EMSPepita EMSNixish
""".split()
)

# ---------------------------------------------------------------- single files

_JASON = "https://raw.githubusercontent.com/jasonhandwriting/JasonHandwriting/e488583c07077850aa4a2a6280baa20374cccde2/"
_CHENYU = "https://raw.githubusercontent.com/Chenyu-otf/chenyuluoyan_thin/6e36815b0bec9f4f948298698d00b27a5f0b65c1/"
_EMS = "https://gitlab.com/oskay/svg-fonts/-/raw/8c71f2d9e1a5292047bb88e5595a766241b82cc6/fonts/EMS/"
_HANZI = "https://raw.githubusercontent.com/skishore/makemeahanzi/bddc96d41bef78427ed0e034e9f7e31d71fd1b92/"
_STIX = "https://raw.githubusercontent.com/stipub/stixfonts/bea1dc9a3cc2d8b57e412dfd0f448a84382dfe46/"

# name → (role, url, licence, licence file or page)
FILES: dict[str, tuple[str, str, str, str]] = {
    # Kai and Fangsong are the print that looks most like writing, so they get more than their share
    "wenkai-light.ttf": ("print", "https://github.com/lxgw/LxgwWenKai/releases/download/v1.530/LXGWWenKai-Light.ttf", "OFL-1.1", "https://github.com/lxgw/LxgwWenKai/blob/main/OFL.txt"),
    "wenkai-regular.ttf": ("print", "https://github.com/lxgw/LxgwWenKai/releases/download/v1.530/LXGWWenKai-Regular.ttf", "OFL-1.1", "https://github.com/lxgw/LxgwWenKai/blob/main/OFL.txt"),
    "zhuque-fangsong.zip": ("print", "https://github.com/TrionesType/zhuque/releases/download/v0.212/ZhuqueFangsong-v0.212.zip", "OFL-1.1", "https://github.com/TrionesType/zhuque/blob/main/LICENSE.txt"),
    # the faces of TeX: slanted letters, roots, brackets and signs in four sizes (`formula.py`)
    "katex.tgz": ("formula", "https://registry.npmjs.org/katex/-/katex-0.16.22.tgz", "OFL-1.1 (the fonts)", "https://github.com/KaTeX/katex-fonts"),
    # written with a ball pen on manuscript paper by the author, traditional characters
    **{
        f"jason{n}.ttf": ("hand", f"{_JASON}JasonHandwriting{n}.ttf", "OFL-1.1", f"{_JASON}README.md")
        for n in range(1, 10)
    },
    "chenyuluoyan.ttf": ("hand", f"{_CHENYU}ChenYuluoyan-2.0-Thin.ttf", "OFL-1.1", f"{_CHENYU}license.txt"),
    "chenyuluoyan-mono.ttf": ("hand", f"{_CHENYU}ChenYuluoyan-Thin-Monospaced.ttf", "OFL-1.1", f"{_CHENYU}license.txt"),
    "xiaolai.ttf": ("hand", "https://github.com/lxgw/kose-font/releases/download/v3.126/Xiaolai-Regular.ttf", "OFL-1.1", "https://github.com/lxgw/kose-font/blob/master/OFL.txt"),
    "yozai-light.ttf": ("hand", "https://github.com/lxgw/yozai-font/releases/download/v0.868/Yozai-Light.ttf", "OFL-1.1", "https://github.com/lxgw/yozai-font/blob/master/OFL.txt"),
    "yozai-regular.ttf": ("hand", "https://github.com/lxgw/yozai-font/releases/download/v0.868/Yozai-Regular.ttf", "OFL-1.1", "https://github.com/lxgw/yozai-font/blob/master/OFL.txt"),
    # the middle lines of 9574 characters, stroke by stroke: written with our own pen, joins and slips
    "hanzi-strokes.txt": ("strokes", f"{_HANZI}graphics.txt", "Arphic Public License", f"{_HANZI}COPYING"),
}

EMS_FONTS = """
EMSAllure EMSBird EMSCapitol EMSCasualHand EMSDecorousScript EMSDelight EMSElfin EMSFelix EMSHerculean EMSInvite EMSLeague
EMSLittlePrincess EMSNeato EMSNixish EMSPancakes EMSPepita EMSQwandry EMSReadability
EMSReadabilityItalic EMSSociety EMSTech
""".split()
# one-line letters (no outline): also written with our own pen
FILES.update({f"{n}.svg": ("lines", f"{_EMS}{n}.svg", "OFL-1.1", f"{_EMS}OFL.txt") for n in EMS_FONTS})
