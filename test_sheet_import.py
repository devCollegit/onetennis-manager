import unittest

from sheet_import import parse_date, parse_slot, parse_time


class SheetNotationTest(unittest.TestCase):
    def test_slot_notation(self):
        self.assertEqual((["월", "수"], "18:40"), parse_slot("월수-오후6:40"))
        self.assertEqual((["수"], "19:00"), parse_slot("수-오후7:00"))
        self.assertEqual((["화", "목"], "10:20"), parse_slot("화목-오전10:20"))
        self.assertEqual((["월", "수", "금"], "19:00"), parse_slot("월수금 오후 7:00"))
        self.assertEqual((["화", "수", "목"], None), parse_slot("화수목-오후"))
        self.assertEqual((["금"], None), parse_slot("금"))
        self.assertEqual((["수"], None), parse_slot("수요일"))
        self.assertEqual(([], None), parse_slot(""))
        self.assertEqual(([], None), parse_slot("쿠폰"))

    def test_time_edges(self):
        self.assertEqual("12:10", parse_time("오후12:10"))
        self.assertEqual("00:30", parse_time("오전12:30"))
        self.assertEqual("21:00", parse_time("21:00"))
        self.assertEqual("18:00", parse_time("6:00"))
        self.assertEqual("09:40", parse_time("9:40"))
        self.assertIsNone(parse_time("오후"))
        self.assertIsNone(parse_time("25:00"))

    def test_date_forms(self):
        self.assertEqual("2026-11-03", parse_date("2026-11-03"))
        self.assertEqual("2026-11-03", parse_date("2026.11.3"))
        self.assertEqual("2026-11-03", parse_date("26/11/03"))
        self.assertEqual("2026-03-04", parse_date("46085"))
        self.assertIsNone(parse_date("11/28(1/4)"))
        self.assertIsNone(parse_date("2026-02-30"))
        self.assertIsNone(parse_date(""))


if __name__ == "__main__":
    unittest.main()
