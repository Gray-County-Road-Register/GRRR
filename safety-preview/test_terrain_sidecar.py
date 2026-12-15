"""Synthetic FGDC fixtures patterned after the pinned original 7075 tile."""

import json
import unittest
from unittest.mock import patch

from terrain_sidecar import DTD, PREFIX, validate_sidecar

URL = PREFIX + "7075.tif"
XML = f"""<?xml version="1.0" encoding="UTF-8"?>
{DTD}
<metadata><idinfo><citation><citeinfo>
<origin>U.S. Geological Survey</origin><pubdate>20210804</pubdate>
<title>USGS Original Product Resolution KS_StatewideFordGray_2018_A18 14S_LG_7075</title>
</citeinfo></citation><timeperd><timeinfo><rngdates>
<begdate>20181230</begdate><enddate>20190318</enddate>
</rngdates></timeinfo></timeperd></idinfo>
<dataqual><lineage><procstep><procdate>20210804</procdate></procstep></lineage></dataqual>
<spdoinfo><rastinfo><rowcount>10000</rowcount><colcount>10000</colcount></rastinfo></spdoinfo>
<spref><horizsys><planar><gridsys><gridsysn>NAD83(HARN) / UTM zone 14N</gridsysn>
<utm><utmzone>14</utmzone></utm></gridsys></planar></horizsys></spref>
<distinfo><stdorder><digform><digtinfo><formname>TIFF</formname></digtinfo>
<digtopt><onlinopt><computer><networka><networkr>{URL}</networkr></networka></computer></onlinopt></digtopt>
</digform></stdorder></distinfo>
<metainfo><metd>20210804</metd><metstdv>FGDC-STD-001-1998</metstdv></metainfo></metadata>"""


class SidecarTests(unittest.TestCase):
    @patch("socket.socket.connect", side_effect=AssertionError("Network access"))
    def test_exact_edition_offline(self, _):
        for tile in ("7070", "7075", "7570", "7575"):
            out = validate_sidecar(XML.replace("7075", tile).encode(), PREFIX + tile + ".tif")
            self.assertEqual(out["tile"], "14S_LG_" + tile)
            self.assertFalse(json.loads(json.dumps(out))["verticalDatumVerified"])

    def test_untrusted_xml(self):
        for doc in (
            XML.replace(DTD, '<!DOCTYPE metadata [<!ENTITY a "x">]>'),
            XML.replace(DTD, DTD + DTD),
            XML.replace("www.fgdc.gov", "example.org"),
            XML.replace(DTD, '<?xml-stylesheet href="file:///none"?>'),
            XML.replace(DTD, '<!DOCTYPE metadata [<!ENTITY a SYSTEM "file:///none">]>'),
            XML.replace(
                "<metadata>", '<metadata><xi:include xmlns:xi="http://www.w3.org/2001/XInclude"/>'
            ),
            XML[:-2],
            XML.replace("UTF-8", "ISO-8859-1"),
        ):
            with self.assertRaises(ValueError):
                validate_sidecar(doc.encode(), URL)
        with self.assertRaises(ValueError):
            validate_sidecar(XML.encode("utf-16-le"), URL)

    def test_drift_or_ambiguity(self):
        for old, new in (
            ("20181230", "20181231"),
            ("20190318", "20190317"),
            ("<metd>20210804", "<metd>20210805"),
            ("20210804", "20210805"),
            ("</title>", "</title><edition>2</edition>"),
            ("</formname>", "</formname><formvern>2</formvern>"),
            ("FGDC-STD-001-1998", "other"),
            ("<utmzone>14", "<utmzone>15"),
            ("NAD83(HARN)", "NAD83"),
            ("10000", "5000"),
            ("7075</title>", "7070</title>"),
            (URL, PREFIX + "7070.tif"),
            (URL, URL + "?v=2"),
            ("</networkr>", "</networkr><networkr>" + URL + "</networkr>"),
            ("</begdate>", "</begdate><begdate>20181230</begdate>"),
        ):
            with self.subTest(old=old), self.assertRaises(ValueError):
                validate_sidecar(XML.replace(old, new).encode(), URL)

    def test_wrong_raster(self):
        for url in (PREFIX + "7070.tif", PREFIX + "7373.tif", URL.replace("https:", "http:"), URL + "?"):
            with self.assertRaises(ValueError):
                validate_sidecar(XML.replace(URL, url).encode(), url)


if __name__ == "__main__":
    unittest.main()
