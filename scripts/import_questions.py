"""Build the server's offline question bank from a pinned ProtoQA archive."""

import argparse
import hashlib
import html
import json
from pathlib import Path
import re
import unicodedata
from urllib.request import urlopen


REVISION = "c6c5696cd0cc18d990499a431c2923cef8003104"
BASE_URL = f"https://raw.githubusercontent.com/iesl/protoqa-data/{REVISION}/"
TRAIN = "data/train/train.jsonl"
DEV = "data/dev/dev.scraped.jsonl"
CROWD = "data/dev/dev.crowdsourced.jsonl"
OMITTED = "data/omitted/omitted.jsonl"
DIGESTS = {
    TRAIN: "7bf8040fe8dd7dfa9b6aaa58862c76c313325737765a4b50883c4561c285fcea",
    DEV: "ed2d094741de9e7eae0091eaeeca8a94104aa49792efdd75bed91d3ab6177576",
    CROWD: "cd3bec04e9ec9294ebf5b75eda6eb0d5abcffec926407eaf852be9c744c67ce5",
    OMITTED: "1da3a98d7a56b08ee53cfe7c6a5914178b17d0eb9973ad67167435b7a3953179",
    "LICENSE": "f5b745ef98087f531e719ee8ca6a96809444573ecc7173c6fa68eaad39b3cc3f",
}
OUTPUT_DIR = Path(__file__).resolve().parents[1] / "data"
NUMERIC = re.compile(r"[+-]?\d+(?:\s*[/.,:-]\s*\d+)*%?")
# A/C is a single term even inside a longer answer or list of alternatives.
SLASH_VARIANTS = re.compile(r"(?:\ba/c\b|[^/])+", re.IGNORECASE)

EXCLUDED_IDS = {
    # The recorded answers belong to a different question.
    "train_q610", "train_q3841", "train_q6772", "train_q8615", "dev-scraped_q9513",
    # The prompt has lost words or numbers needed to answer it.
    "train_q5710", "train_q9805", "dev-scraped_q4423",
}

# The first form is displayed. Additional forms are accepted guesses.
ANSWER_CORRECTIONS = {
    "train_q296": {"juliettejuliet": ("Juliet",)},
    "train_q397": {"hast": ("host",)},
    "train_q2907": {"late": ("latte",), "esspresso": ("espresso",)},
    "train_q9545": {"marin l. king, jr.": ("Martin Luther King, Jr.", "Martin Luther King", "marin l. king, jr.")},
    "dev-scraped_q9173": {"no/lose money": ("no money/lose money",)},
    # Both source rows give the same trick 15 points. Score that slot once.
    "dev-scraped_q9303": {"rollover": None, "roll over": ("roll over", "rollover")},
}

# Crowdsourced clusters contain respondent phrasings but have no display title.
# Supply short board labels while retaining the upstream counts and phrasings.
CROWD_LABELS = {
    "r1q5": ["Wash up", "Eat breakfast", "Get dressed", "Secure the house", "Check appearance",
             "Say goodbye", "Go jogging", "Pray"],
    "r1q6": ["Cake", "Pie", "Ice cream or custard", "Pancakes or waffles"],
    "r1q7": ["Pumpkin", "Cabbage or lettuce", "Melon", "Cucumber or zucchini",
             "Cauliflower", "Potato", "Tomato"],
    "r1q10": ["Recreation room", "Business or office", "Workshop or studio",
              "Entertainment venue", "Living space", "Storage"],
    "r2q8": ["Security guard", "Medical staff", "Nightlife worker", "Police officer",
             "Food service", "Air traffic controller", "Programmer", "Taxi driver"],
    "r2q21": ["Cheese", "Flour or dough", "Tomatoes or sauce", "Pepperoni", "Butter", "Ham", "Pasta", "Yeast"],
}


def clean(text):
    return " ".join(html.unescape(text).split())


def words(text):
    text = unicodedata.normalize("NFKD", text.casefold())
    return " ".join(re.findall(r"[a-z0-9]+", text.replace("’", "").replace("'", "")))


def answer_key(label):
    if NUMERIC.fullmatch(label):
        return label.replace(" ", "")
    key = words(label)
    return re.sub(r"^(an?|the) (?=.)", "", key)


def make_answers(question_id, clusters):
    if not 4 <= len(clusters) <= 8:
        return []
    answers = []
    seen = set()
    for cluster in clusters.values():
        score = cluster["count"]
        strings = [clean(s) for s in cluster["answers"]]
        if type(score) is not int or score < 1 or not strings:
            return []
        forms = ANSWER_CORRECTIONS.get(question_id, {}).get(strings[0], (strings[0],))
        if forms is None:
            continue
        label = forms[0]
        key = answer_key(label)
        if not key or key in seen:
            return []
        seen.add(key)
        aliases = [*strings[1:], *forms[1:]]
        if "/" in label and not re.search(r"\d\s*/\s*\d", label):
            aliases.extend(part.strip() for part in SLASH_VARIANTS.findall(label))
        if question_id == "train_q2630" and re.fullmatch(r"\$\d+", label):
            aliases.append(label + ".00")
        if question_id == "train_q4048" and re.fullmatch(r"\d+ days?", label):
            aliases.append(label.split()[0])
        aliases = list(dict.fromkeys(s for s in aliases if s and answer_key(s) != key))
        answers.append({"label": label, "points": score, "aliases": aliases})
    if len(answers) < 4 or sum(answer["points"] for answer in answers) > 100:
        return []
    return sorted(answers, key=lambda answer: -answer["points"])


def build_bank(records, omitted):
    seen = {words(clean(row["question"]["original"])) for row in omitted}
    boards = []
    for row in records:
        question_id = row["metadata"]["id"]
        if question_id in EXCLUDED_IDS:
            continue
        prompt = clean(row["question"]["original"])
        key = words(prompt)
        if not key or key in seen:
            continue
        answers = make_answers(question_id, row["answers"]["clusters"])
        if answers:
            seen.add(key)
            boards.append({
                "id": question_id,
                "source": row["metadata"]["source"],
                "prompt": prompt,
                "answers": answers,
            })
    return boards


def read_input(name, source_dir):
    if source_dir:
        raw = (source_dir / name).read_bytes()
    else:
        with urlopen(BASE_URL + name, timeout=45) as response:
            raw = response.read()
    if hashlib.sha256(raw).hexdigest() != DIGESTS[name]:
        raise ValueError(f"Unexpected SHA-256 for {name} at {REVISION}")
    return raw


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-dir", type=Path, help="use a local pinned upstream checkout")
    parser.add_argument("--check", action="store_true", help="verify the checked-in output byte-for-byte")
    args = parser.parse_args()
    inputs = {name: read_input(name, args.source_dir) for name in DIGESTS}

    def rows(name):
        return [json.loads(line) for line in inputs[name].splitlines() if line.strip()]

    archive = rows(TRAIN) + rows(DEV)
    curated = []
    for row in rows(CROWD):
        question_id = row["metadata"]["id"]
        if question_id in CROWD_LABELS:
            for i, label in enumerate(CROWD_LABELS[question_id]):
                row["answers"]["clusters"][f"{question_id}.{i}"]["answers"].insert(0, label)
            curated.append(row)
    boards = build_bank(archive + curated, rows(OMITTED))
    encoded = ",\n".join(json.dumps(board, ensure_ascii=False, separators=(",", ":")) for board in boards)
    files = {"questions.json": ("[\n" + encoded + "\n]\n").encode(), "PROTOQA-LICENSE.txt": inputs["LICENSE"]}
    if args.check:
        for filename, content in files.items():
            if (OUTPUT_DIR / filename).read_bytes() != content:
                raise SystemExit(f"Imported content differs from data/{filename}")
    else:
        OUTPUT_DIR.mkdir(exist_ok=True)
        for filename, content in files.items():
            (OUTPUT_DIR / filename).write_bytes(content)
    print(f"{len(boards):,} playable boards from {len(archive):,} archive records and "
          f"{len(curated)} curated crowdsourced records at {REVISION}.")


if __name__ == "__main__":
    main()
