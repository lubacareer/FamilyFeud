# Question bank and credits

Survey Night includes 8,347 English game boards adapted from **ProtoQA** by Michael Boratko, Xiang Lorraine Li, Tim O’Gorman, Rajarshi Das, Dan Le, and Andrew McCallum (2020). The authors distribute the dataset under Creative Commons Attribution 4.0 International. [Dataset](https://github.com/iesl/protoqa-data/tree/c6c5696cd0cc18d990499a431c2923cef8003104) · [Paper](https://aclanthology.org/2020.emnlp-main.85/) · [License](./PROTOQA-LICENSE.txt)

Of 9,762 fan-transcribed records, 8,341 qualify and 1,421 are excluded. Another six boards come from 52 independently crowdsourced surveys. Each board retains its upstream ID and source. The archived prompts reflect the era and audience of those surveys, including occasional transcription errors and dated wording. [Authors’ data statement](https://github.com/iesl/protoqa-data/blob/c6c5696cd0cc18d990499a431c2923cef8003104/DATASTATEMENT.md)

## Adaptations

The importer reads 8,782 training records and 980 development records. It checks the upstream omission list and keeps distinct prompts with four to eight distinct, nonempty answer labels, positive integer points, and a board total of at most 100. It cleans spacing and HTML entities, sorts answers by their recorded points, preserves source order on ties, and derives accepted alternatives from slash-separated text. It retains the original point values even when only some survey answers made the board.

For the six curated surveys the importer gives each cluster a readable board label and retains the responses in that cluster as accepted guesses. Forty-six crowdsourced records are outside this selection.

The importer records corrections by upstream ID. It excludes five boards with unrelated answers and three with incomplete prompts. It corrects transcribed names and words, adds the currency and day-count formats requested by two prompts, and keeps the abbreviation “A/C” whole. On the dog-trick board the source lists “rollover” and “roll over” at 15 points each. Both spellings reveal the same 15-point slot in the game. [Importer corrections](../scripts/import_questions.py)

## Reproduction

The server reads the checked-in bank locally. Rebuilding it requires Python 3 and about 7 MB of upstream data. Run these commands from the repository root.

```sh
python scripts/import_questions.py
python scripts/import_questions.py --check
python -m unittest discover -s scripts -p "test_*.py"
```

The importer verifies SHA-256 digests for all five source files. Use `--source-dir PATH` to read those files from a local copy of the pinned revision. The `--check` option compares the output to the checked-in bank and license byte for byte.
