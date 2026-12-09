#!/usr/bin/env python3
"""Validate JSON source documents and build the static Pages catalogue."""

from __future__ import annotations

import json
from datetime import date
import re
import shutil
from pathlib import Path
from typing import Any
from urllib.parse import urlparse


ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "documents"
SITE = ROOT / "_site"
BLOCK_TYPES = {"heading", "paragraph", "list", "quote", "code", "link", "separator", "diagram", "image", "table", "callout", "chart"}


def validate_metadata(meta: dict, location: str) -> None:
    if not isinstance(meta, dict) or meta.keys() - {"date", "statut", "version", "sources"}:
        raise ValueError(f"{location} : métadonnées invalides")
    for key in ("date", "statut", "version"):
        if key in meta and not (isinstance(meta[key], str) and meta[key]):
            raise ValueError(f"{location} : {key} doit être un texte non vide")
    if "date" in meta:
        if not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", meta["date"]):
            raise ValueError(f"{location} : date attendue au format AAAA-MM-JJ")
        date.fromisoformat(meta["date"])
    sources = meta.get("sources", [])
    if not isinstance(sources, list):
        raise ValueError(f"{location} : sources doit être une liste")
    for source in sources:
        if (not isinstance(source, dict) or source.keys() != {"title", "url"}
                or not all(isinstance(value, str) and value for value in source.values())
                or not source["url"].startswith("https://") or not urlparse(source["url"]).hostname):
            raise ValueError(f"{location} : source attendue avec title et url HTTPS")


def validate_table(block: dict, location: str) -> None:
    headers = block.get("headers")
    if not isinstance(headers, list) or not headers or not all(isinstance(h, str) and h for h in headers):
        raise ValueError(f"{location} : headers doit contenir au moins un en-tête de texte non vide")
    if block.keys() - {"type", "headers", "rows", "caption"} or not isinstance(block.get("caption", ""), str):
        raise ValueError(f"{location} : propriété de tableau inconnue ou légende invalide")
    if not isinstance(block.get("rows"), list):
        raise ValueError(f"{location} : rows doit être une liste de lignes")
    for number, row in enumerate(block["rows"], 1):
        if not isinstance(row, list) or len(row) != len(headers) or not all(isinstance(cell, str) for cell in row):
            raise ValueError(f"{location} : ligne {number}, {len(headers)} cellules de texte attendues")


def validate_image_source(value: Any, location: str) -> None:
    if not isinstance(value, str) or not re.fullmatch(r"(assets/[^\s<>]+|https://[^/\s<>]+(?:/[^\s<>]*)?)", value):
        raise ValueError(f"{location} : indiquez un chemin assets/ ou une URL HTTPS")


def validate_diagram(block: dict, location: str) -> None:
    def has_text(value: Any) -> bool:
        return isinstance(value, str) and len(value) > 0

    if not has_text(block.get("title")) or block.keys() - {"type", "title", "nodes", "edges"}:
        raise ValueError(f"{location} : titre absent ou propriété de diagramme inconnue")
    nodes = block.get("nodes")
    if not isinstance(nodes, list) or not nodes:
        raise ValueError(f"{location} : nodes doit contenir au moins un nœud")
    ids = set()
    for node in nodes:
        required = {"id", "label", "reference", "url"}
        allowed = required | {"description", "marker"}
        if (not isinstance(node, dict) or not required.issubset(node) or node.keys() - allowed
                or not all(has_text(node.get(key)) for key in required)
                or ("description" in node and not has_text(node["description"]))
                or ("marker" in node and (not has_text(node["marker"]) or len(node["marker"]) > 20))):
            raise ValueError(f"{location} : chaque nœud doit avoir un id, un label, une référence et une URL; description et marker facultatifs")
        parsed_url = urlparse(node["url"])
        if parsed_url.scheme != "https" or not parsed_url.netloc:
            raise ValueError(f"{location} : chaque URL de nœud doit être une adresse HTTPS valide")
        if node["id"] in ids:
            raise ValueError(f"{location} : identifiant de nœud en double « {node['id']} »")
        ids.add(node["id"])
    if not isinstance(block.get("edges"), list):
        raise ValueError(f"{location} : edges doit être une liste")
    for edge in block["edges"]:
        if (not isinstance(edge, dict) or edge.keys() - {"from", "to", "label"}
                or not all(has_text(value) for value in edge.values())
                or edge.get("from") not in ids or edge.get("to") not in ids):
            raise ValueError(f"{location} : lien invalide, vérifiez from, to et le label facultatif")


def read_document(path: Path) -> dict[str, Any]:
    try:
        document = json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, json.JSONDecodeError) as error:
        raise ValueError(f"{path.relative_to(ROOT)} : JSON illisible ({error})") from error

    if not isinstance(document, dict):
        raise ValueError(f"{path.relative_to(ROOT)} : la racine JSON doit être un objet")
    if document.get("schemaVersion") != 1:
        raise ValueError(f"{path.relative_to(ROOT)} : schemaVersion doit valoir 1")
    for field in ("title", "description", "category", "content"):
        if field not in document:
            raise ValueError(f"{path.relative_to(ROOT)} : champ requis manquant « {field} »")
    if not all(isinstance(document[field], str) for field in ("title", "description", "category")):
        raise ValueError(f"{path.relative_to(ROOT)} : title, description et category doivent être du texte")
    if not document["title"].strip() or not document["category"].strip():
        raise ValueError(f"{path.relative_to(ROOT)} : title et category ne peuvent pas être vides")
    if not isinstance(document["content"], list) or not document["content"]:
        raise ValueError(f"{path.relative_to(ROOT)} : content doit être une liste non vide")

    if "icon" in document:
        validate_image_source(document["icon"], f"{path.relative_to(ROOT)} : icon")
    if "metadata" in document:
        validate_metadata(document["metadata"], str(path))
    location = str(path.relative_to(ROOT))
    validate_blocks(document["content"], location)
    if "pptx" in document:
        presentation = document["pptx"]
        if (not isinstance(presentation, dict) or presentation.keys() != {"slides"}
                or not isinstance(presentation["slides"], list) or not presentation["slides"]):
            raise ValueError(f"{location} : pptx.slides doit contenir au moins une diapositive")
        for index, slide in enumerate(presentation["slides"], 1):
            section = f"{location} : pptx.slides[{index}]"
            if (not isinstance(slide, dict) or slide.keys() - {"type", "title", "content"}
                    or slide.get("type") != "slide"
                    or not isinstance(slide.get("title", " "), str) or not slide.get("title", " ").strip()
                    or not isinstance(slide.get("content"), list) or not slide["content"]):
                raise ValueError(f"{section} : bloc slide avec contenu non vide attendu")
            validate_blocks(slide["content"], section)
            allowed = {"paragraph", "list", "quote", "code", "link", "callout", "image", "diagram", "chart"}
            if any(block["type"] not in allowed for block in slide["content"]):
                raise ValueError(f"{section} : type de bloc non pris en charge dans une diapositive")

    return document


def validate_blocks(blocks: list, section: str) -> None:
    for index, block in enumerate(blocks, start=1):
        location = f"{section} : bloc {index}"
        if not isinstance(block, dict) or block.get("type") not in BLOCK_TYPES:
            raise ValueError(f"{location} : type attendu parmi {', '.join(sorted(BLOCK_TYPES))}")
        kind = block["type"]
        if kind == "paragraph" and "pptx" in block and not isinstance(block["pptx"], bool):
            raise ValueError(f"{location} : pptx doit être un booléen")
        if kind == "callout" and (block.keys() != {"type", "variant", "text"}
                or block["variant"] not in ("fait", "hypothèse", "attention", "danger")
                or not isinstance(block["text"], str) or not block["text"]):
            raise ValueError(f"{location} : callout attendu avec variant et text")
        if kind == "chart" and (block.keys() != {"type", "title", "spec"}
                or not isinstance(block["title"], str) or not block["title"]
                or not isinstance(block["spec"], dict)
                or not block["spec"].keys() & {"mark", "layer", "facet", "repeat", "concat", "vconcat", "hconcat"}):
            raise ValueError(f"{location} : graphique attendu avec title et spec Vega-Lite")
        if kind == "table":
            validate_table(block, location)
        if kind == "heading" and "icon" in block:
            validate_image_source(block["icon"], location)
        if kind == "image":
            validate_image_source(block.get("src"), location)
            if (block.keys() - {"type", "src", "alt", "caption"}
                    or not isinstance(block.get("alt"), str) or not isinstance(block.get("caption", ""), str)):
                raise ValueError(f"{location} : image attendue avec src, alt et une légende caption facultative")
        if kind == "diagram":
            validate_diagram(block, location)
        if kind in {"heading", "paragraph", "quote", "code", "link"} and not isinstance(block.get("text"), str):
            raise ValueError(f"{location} : le champ text doit être du texte")
        if kind == "link":
            url = block.get("url")
            parsed_url = urlparse(url) if isinstance(url, str) else None
            if not parsed_url or parsed_url.scheme != "https" or not parsed_url.netloc:
                raise ValueError(f"{location} : url doit être une adresse HTTPS valide")
        if kind == "heading" and block.get("level") not in {1, 2, 3}:
            raise ValueError(f"{location} : level doit être 1, 2 ou 3")
        if kind == "list" and "ordered" in block and not isinstance(block["ordered"], bool):
            raise ValueError(f"{location} : ordered doit être un booléen")
        if kind == "list" and "itemClass" in block and block["itemClass"] != "diagram-arrow":
            raise ValueError(f"{location} : itemClass doit valoir diagram-arrow")
        if kind == "list" and (
            not isinstance(block.get("items"), list)
            or not block["items"]
            or not all(isinstance(item, str) for item in block["items"])
        ):
            raise ValueError(f"{location} : items doit être une liste non vide de textes")
        if kind == "list":
            for item_number, item in enumerate(block["items"], 1):
                if len(item) > 220:
                    raise ValueError(f"{location} : puce {item_number}, {len(item)} caractères pour un maximum de 220")



def build_catalog() -> list[dict[str, str | bool]]:
    catalog = []
    if not SOURCE.exists():
        return catalog

    for path in sorted(SOURCE.rglob("*.json"), key=lambda item: item.relative_to(SOURCE).as_posix().casefold()):
        relative = path.relative_to(SOURCE)
        if any(part.startswith(".") for part in relative.parts):
            continue
        document = read_document(path)
        catalog.append(
            {
                "id": relative.with_suffix("").as_posix(),
                "title": document["title"],
                "description": document["description"],
                "category": document["category"],
                "source": f"documents/{relative.as_posix()}",
                "filename": str(document.get("filename") or path.stem),
                "hasPresentation": "pptx" in document or any(
                    block["type"] == "list" and block.get("itemClass") == "diagram-arrow"
                    for block in document["content"]
                ),
            }
        )
    return catalog


def build() -> None:
    catalog = build_catalog()
    if SITE.exists():
        if SITE.resolve().parent != ROOT.resolve():
            raise RuntimeError(f"Refus de nettoyer un dossier hors du dépôt : {SITE}")
        shutil.rmtree(SITE)
    SITE.mkdir(parents=True)

    for name in ("index.html", "assets", "schemas", "data", "templates"):
        source = ROOT / name
        target = SITE / name
        if source.is_dir():
            shutil.copytree(source, target)
        elif source.is_file():
            shutil.copy2(source, target)

    for item in catalog:
        relative = Path(item["source"]).relative_to("documents")
        target = SITE / "documents" / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(SOURCE / relative, target)

    (SITE / "catalog.json").write_text(
        json.dumps(catalog, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    (SITE / ".nojekyll").touch()
    print(f"Catalogue créé avec {len(catalog)} document(s).")


if __name__ == "__main__":
    build()


