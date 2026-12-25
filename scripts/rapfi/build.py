"""把 Rapfi 编译成网页能跑的 wasm（单线程、SIMD）。产物在 src/lab/rapfi/。

用法：python3 scripts/rapfi/build.py <rapfi 源码> <emcc 所在目录>
源码：https://github.com/dotb1ue/rapfi  提交 7149249201eb1f65a834bc900f22ee202127c346（GPL-3.0，没有改动）
棋力数据：https://github.com/dotb1ue/rapfi-networks（CC0）
  mix9svq/mix9svqfreestyle_bsmix.bin.lz4 → public/models/rapfi-free.bin
  classical/model260809.bin             → public/models/rapfi-base.bin
"""
import os, re, subprocess, sys
from concurrent.futures import ThreadPoolExecutor

root, emsdk = map(os.path.abspath, sys.argv[1:3])
here = os.path.dirname(os.path.abspath(__file__))
out = os.path.join(here, '../../src/lab/rapfi')
os.chdir(os.path.join(root, 'Rapfi'))
obj = os.path.join(root, 'build-wasm')
os.makedirs(obj, exist_ok=True)
src = re.search(r'set\(CORE_SOURCES(.*?)\)', open('CMakeLists.txt').read(), re.S)[1].split()
src += ['external/lz4/src/lz4_all.c', 'external/lz4/src/xxhash.c']
inc = [x for d in ('cpptoml', 'cxxopts', 'lz4', 'simde') for x in ('-I', f'external/{d}/include')]
common = ['-O3', '-flto', '-msimd128', '-fwasm-exceptions', '-DNDEBUG', '-DUSE_WASM_SIMD', '-ffp-contract=off', '-w']


def compile(f):
    o = os.path.join(obj, f.replace('/', '_') + '.o')
    cc = [f'{emsdk}/emcc'] if f.endswith('.c') else [f'{emsdk}/em++', '-std=c++17']
    r = subprocess.run(['nice', '-n', '10', *cc, *common, '-I', '.', *inc, '-c', f, '-o', o], capture_output=True, text=True)
    if r.returncode:
        sys.exit(f + '\n' + r.stderr[:2000])
    return o


first = compile(src[0])  # 第一个会顺带生成系统库，先单独跑
with ThreadPoolExecutor(6) as ex:
    objs = [first, *ex.map(compile, src[1:])]
r = subprocess.run([
    'nice', '-n', '10', f'{emsdk}/em++', *common, *objs, '-o', f'{out}/rapfi.mjs',
    '--pre-js', 'emscripten/preamble.js',
    '-sMODULARIZE=1', '-sEXPORT_ES6=1', '-sENVIRONMENT=worker,node', '-sFORCE_FILESYSTEM=1',
    "-sEXPORTED_FUNCTIONS=_main,_gomocupLoopOnce,_emscripten_force_exit", '-sEXPORTED_RUNTIME_METHODS=cwrap,FS',
    '-sEXIT_RUNTIME=1', '-sALLOW_MEMORY_GROWTH=1', '-sGROWABLE_ARRAYBUFFERS=0', '-sSTACK_SIZE=2MB',
], text=True)
sys.exit(r.returncode)
