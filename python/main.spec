# -*- mode: python ; coding: utf-8 -*-

from PyInstaller.utils.hooks import copy_metadata, collect_data_files

block_cipher = None

# Copy package metadata to fix importlib.metadata.version() calls
# nidaqmx uses importlib.metadata.version(__name__) in __init__.py
# which requires the .dist-info directory to be bundled
datas = []
datas += copy_metadata('nidaqmx')
datas += copy_metadata('imageio')  # Required for imageio.v2 imports in camera modules

# Optional: Include nidaqmx data files (like _installer_metadata.json)
# This is used by the nidaqmx.installdriver() CLI command
datas += collect_data_files('nidaqmx', include_py_files=False)

a = Analysis(
    ['main.py'],
    pathex=['.', './python'],  # Include both project root and python/ for dual import paths
    binaries=[],
    datas=datas,
    hiddenimports=[
        'numpy',
        'pypylon',
        'imageio',
        'nidaqmx',
        'PIL',
        'PIL.Image',
        # Hardware modules - both import paths needed for bundled app
        # ipc_handler.py tries 'hardware.*' first, then falls back to 'python.hardware.*'
        'hardware',
        'hardware.camera',
        'hardware.camera_mock',
        'hardware.camera_types',
        'hardware.daq',
        'hardware.daq_mock',
        'hardware.daq_types',
        'hardware.scan_preview',
        'hardware.scanner',
        'hardware.scanner_types',
        'hardware.turntable_steps',
        # Development/fallback import paths
        'python.hardware',
        'python.hardware.camera',
        'python.hardware.camera_mock',
        'python.hardware.camera_types',
        'python.hardware.daq',
        'python.hardware.daq_mock',
        'python.hardware.daq_types',
        'python.hardware.scan_preview',
        'python.hardware.scanner',
        'python.hardware.scanner_types',
        'python.hardware.turntable_steps',
        # Shared, lock-protected stdout writer (#316) — ipc_handler.py and the
        # hardware.* modules above all import this via the same try/except
        # dual-path pattern, so it needs the same explicit declaration.
        'protocol_io',
        'python.protocol_io',
        # GraviScan modules — SANE scanner backend
        'sane',  # Optional: warns if missing on macOS/Windows, does not fail build
        'graviscan',
        'graviscan.scan_regions',
        'graviscan.scan_worker',
        'python.graviscan',
        'python.graviscan.scan_regions',
        'python.graviscan.scan_worker',
        # QR decoding for graviscan:verify-plates (--decode-qr-batch mode).
        # cv2 itself is picked up by PyInstaller's opencv hook, but the
        # qr_reader module is imported lazily inside decode_qr_batch_mode()
        # under both import paths, so it must be declared explicitly.
        'cv2',
        'graviscan.qr_reader',
        'python.graviscan.qr_reader',
    ],
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[
        'pytest',
        'pytest-cov',
        'pytest-mock',
        '_pytest',
        'tests',
        'python.tests',
    ],
    win_no_prefer_redirects=False,
    win_private_assemblies=False,
    cipher=block_cipher,
    noarchive=False,
)

pyz = PYZ(a.pure, a.zipped_data, cipher=block_cipher)

exe = EXE(
    pyz,
    a.scripts,
    a.binaries,
    a.zipfiles,
    a.datas,
    [],
    name='bloom-hardware',
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=True,
    upx_exclude=[],
    runtime_tmpdir=None,
    console=True,
    disable_windowed_traceback=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
)
