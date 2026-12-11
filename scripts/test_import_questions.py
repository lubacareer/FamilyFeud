import unittest

from import_questions import build_bank


def record(question_id, prompt, entries):
    return {
        "metadata": {"id": question_id, "source": "https://www.familyfeudinfo.com"},
        "question": {"original": prompt, "normalized": prompt.lower()},
        "answers": {
            "clusters": {
                str(i): {"answers": [answer], "count": score}
                for i, (answer, score) in enumerate(entries)
            }
        },
    }


class ImportQuestionsTests(unittest.TestCase):
    def setUp(self):
        self.answers = [("Candy/sweets", 17), ("a dog", 27), ("TV", 17), ("cars", 9)]

    def test_sorts_by_count_breaks_ties_by_source_order_and_preserves_total(self):
        boards = build_bank([record("a", "  Name  something. ", self.answers)], [])
        self.assertEqual(len(boards), 1)
        board = boards[0]
        self.assertEqual(board["prompt"], "Name something.")
        self.assertEqual(board["source"], "https://www.familyfeudinfo.com")
        self.assertEqual([a["points"] for a in board["answers"]], [27, 17, 17, 9])
        self.assertEqual(board["answers"][1]["label"], "Candy/sweets")
        self.assertEqual(board["answers"][1]["aliases"], ["Candy", "sweets"])
        self.assertEqual(board["answers"][2]["label"], "TV")

    def test_deduplicates_prompts_and_excludes_upstream_omissions(self):
        rows = [
            record("a", "What's   cooking?", self.answers),
            record("b", "What’s cooking!", self.answers),
            record("c", "Should be omitted?", self.answers),
        ]
        omitted = [record("omission.1", "should BE omitted", self.answers)]
        self.assertEqual([b["id"] for b in build_bank(rows, omitted)], ["a"])

    def test_rejects_incomplete_ambiguous_and_out_of_range_boards(self):
        invalid = [
            self.answers[:3],
            self.answers + [("more " + str(i), 1) for i in range(5)],
            [("A", 101), ("B", 1), ("C", 2), ("D", 3)],
            [("A", 0), ("B", 1), ("C", 2), ("D", 3)],
            [("", 7), ("B", 1), ("C", 2), ("D", 3)],
            [("a dog", 7), ("dog", 3), ("doghouse", 2), ("cat", 1)],
        ]
        for entries in invalid:
            with self.subTest(entries=entries):
                self.assertEqual(build_bank([record("a", "Something?", entries)], []), [])

    def test_preserves_fraction_and_alphanumeric_answers_as_whole_labels(self):
        board = build_bank([record("a", "Pick a number", [
            ("1/2", 9), ("1/4", 7), ("24/7", 5), ("R2-D2", 2)
        ])], [])[0]
        self.assertEqual(board["answers"][0]["aliases"], [])

    def test_keeps_air_conditioning_whole_but_splits_full_alternatives(self):
        board = build_bank([record("a", "Choose a feature", [
            ("heater/A/C", 9), ("use less a/c", 8), ("on/off", 7), ("TV", 6),
        ])], [])[0]
        self.assertEqual(board["answers"][0]["aliases"], ["heater", "A/C"])
        self.assertEqual(board["answers"][1]["aliases"], [])
        self.assertEqual(board["answers"][2]["aliases"], ["on", "off"])

    def test_excludes_reviewed_records_by_id_without_removing_a_valid_prompt(self):
        entries = [
            record("train_q5710", "movie studio.", self.answers),
            record("train_q3841", "A complete prompt?", self.answers),
            record("different-id", "A complete prompt?", self.answers),
        ]
        self.assertEqual([b["id"] for b in build_bank(entries, [])], ["different-id"])


if __name__ == "__main__":
    unittest.main()
