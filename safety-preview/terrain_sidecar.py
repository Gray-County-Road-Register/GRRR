"""Offline identity checks for the four native Ford/Gray DEM sidecars."""

import re
from xml.etree import ElementTree as ET

PREFIX = (
    "https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/OPR/Projects/"
    "KS_StatewideFordGray_2018_A18/KS_StatewideFordGray_1_2018/TIFF/"
    "USGS_OPR_KS_StatewideFordGray_2018_A18_14S_LG_"
)
DTD = '<!DOCTYPE metadata SYSTEM "https://www.fgdc.gov/schemas/metadata/fgdc-std-001-1998.dtd">'


def validate_sidecar(data: bytes, expected_url: str) -> dict:
    """Check a bound raster URL and its observed edition. Never resolve XML references."""
    match = re.fullmatch(re.escape(PREFIX) + r"(7070|7075|7570|7575)\.tif", expected_url)
    if not match or not isinstance(data, bytes) or not 0 < len(data) <= 4 * 1024**2:
        raise ValueError("Unexpected native raster or sidecar size")
    # Strip the exact inert FGDC declaration before parsing. Reject internal
    # subsets, entity declarations, alternative DTDs and non-UTF-8 input.
    body = data.decode("utf-8-sig")
    if "\x00" in body or "<!ENTITY" in body.upper():
        raise ValueError("Invalid sidecar encoding or entity declaration")
    body = re.sub(r'\A<\?xml version="1\.0" encoding="UTF-8"\?>\s*', "", body)
    body = body.lstrip().removeprefix(DTD)
    if "<!DOCTYPE" in body.upper() or "<?" in body:
        raise ValueError("Unexpected sidecar declaration")
    try:
        root = ET.fromstring(body)
    except ET.ParseError as exc:
        raise ValueError("Malformed sidecar") from exc
    if root.tag != "metadata" or any(e.tag.startswith("{") for e in root.iter()):
        raise ValueError("Unexpected sidecar document type")

    def require(path, expected):
        elements = root.findall(path)
        if len(elements) != 1 or len(elements[0]) or (elements[0].text or "").strip() != expected:
            raise ValueError("Missing, ambiguous or changed sidecar field " + path)
        return expected

    tile = "14S_LG_" + match[1]
    cite = "idinfo/citation/citeinfo/"
    dates = "idinfo/timeperd/timeinfo/rngdates/"
    grid = "spref/horizsys/planar/gridsys/"
    # Observed native FGDC records identify their edition by dates only.
    # An explicit edition or format revision needs a fresh review.
    if any(root.find(".//" + tag) is not None for tag in ("edition", "formvern", "formverd")):
        raise ValueError("Unexpected explicit edition or format version")
    require(cite + "origin", "U.S. Geological Survey")
    require(cite + "title", "USGS Original Product Resolution KS_StatewideFordGray_2018_A18 " + tile)
    require("distinfo/stdorder/digform/digtinfo/formname", "TIFF")
    require("distinfo/stdorder/digform/digtopt/onlinopt/computer/networka/networkr", expected_url)
    require(".//networkr", expected_url)
    require("spdoinfo/rastinfo/rowcount", "10000")
    require("spdoinfo/rastinfo/colcount", "10000")
    require(grid + "utm/utmzone", "14")
    return {
        "tile": tile,
        "rasterURL": expected_url,
        "beginDate": require(dates + "begdate", "20181230"),
        "endDate": require(dates + "enddate", "20190318"),
        "publicationDate": require(cite + "pubdate", "20210804"),
        "processingDate": require("dataqual/lineage/procstep/procdate", "20210804"),
        "metadataDate": require("metainfo/metd", "20210804"),
        "metadataStandard": require("metainfo/metstdv", "FGDC-STD-001-1998"),
        "horizontal": require(grid + "gridsysn", "NAD83(HARN) / UTM zone 14N"),
        "verticalDatumVerified": False,
    }
