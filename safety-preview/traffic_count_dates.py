"""Count-date provenance: reported epoch is not evidence of physical counting."""
from collections import Counter
from datetime import date, datetime, timedelta, timezone

# Observed encoding patterns in the pinned December 2026 pilot. They are
# candidates for a nominal year marker, not a provider timezone declaration.
NOMINAL_HOUR = {"AADT_Flow_Map": 0, "AADT_NonState": 6}
EPOCH = datetime(1970, 1, 1, tzinfo=timezone.utc)


def reported_count_dates(layer, properties, as_of, source_reference=None,
                         verified_evidence=None):
    """Aggregate raw ArcGIS milliseconds in UTC without inventing local dates.

    verified_evidence is a separate, reviewed event-keyed input, never sourced
    from the AADT feature properties. Production currently has no such input.
    """
    if layer not in NOMINAL_HOUR:
        raise ValueError("not an AADT layer")
    if not isinstance(as_of, datetime) or as_of.tzinfo is None:
        raise ValueError("as_of must be timezone-aware")
    as_of = as_of.astimezone(timezone.utc)
    evidence = verified_evidence if verified_evidence is not None else {}
    states = Counter(dict(missing=0, invalid=0, future=0,
                          nominalYearDateCandidate=0, ambiguous=0))
    reported = Counter()
    times = Counter()
    relations = Counter(dict(sameYear=0, earlierYear=0, laterYear=0))
    physical = Counter()
    seen = set()
    for p in properties:
        event = p["EventID"]
        if event in seen:
            raise ValueError("duplicate event")
        seen.add(event)
        raw = p.get("AADTCountDate")
        instant = None
        if raw is None:
            states["missing"] += 1
        elif type(raw) is not int:
            states["invalid"] += 1
        else:
            try:
                instant = EPOCH + timedelta(milliseconds=raw)
            except OverflowError:
                pass
            if instant is None or instant.year < 1900:
                states["invalid"] += 1
            elif instant > as_of:
                states["future"] += 1
            else:
                estimate = int(p["AADTCountYear"])
                reported[instant.date().isoformat()] += 1
                times[instant.time().isoformat()] += 1
                relations["sameYear" if instant.year == estimate else
                          "earlierYear" if instant.year < estimate else "laterYear"] += 1
                nominal = (instant.year == estimate and instant.month == 1
                           and instant.day == 1 and instant.hour == NOMINAL_HOUR[layer]
                           and instant.minute == instant.second == instant.microsecond == 0)
                states["nominalYearDateCandidate" if nominal else "ambiguous"] += 1
        if event in evidence:
            record = evidence[event]
            if (record.get("layer") != layer or record.get("eventId") != event
                    or record.get("estimateYear") != int(p["AADTCountYear"])
                    or record.get("verified") is not True
                    or not isinstance(record.get("evidenceRef"), str)
                    or not record["evidenceRef"].strip()):
                raise ValueError("unverified or mis-scoped measurement evidence")
            raw_date = record.get("physicalCountDate")
            try:
                measured = date.fromisoformat(raw_date)
            except (TypeError, ValueError) as exc:
                raise ValueError("invalid verified physical count date") from exc
            if (measured.isoformat() != raw_date or measured.year < 1900
                    or measured > as_of.date()):
                raise ValueError("invalid verified physical count date")
            physical[raw_date] += 1
    if set(evidence) - seen:
        raise ValueError("measurement evidence does not match an event")
    n = len(properties)
    verified = sum(physical.values())
    return {
        "sourceField": "AADTCountDate",
        "sourceTimeReference": source_reference,
        "dateSemantics": "unknown; source-reported epoch is not a physical count date",
        "epochRepresentation": "integer milliseconds decoded in UTC; no local timezone inferred",
        "asOfUTC": as_of.isoformat(),
        "reportedUtcDates": dict(reported),
        "reportedUtcTimes": dict(times),
        "statusCounts": dict(states),
        "reportedYearRelation": dict(relations),
        "physicalCountDates": {"verifiedDates": dict(physical), "verified": verified,
                               "unknown": n - verified},
        "records": n,
    }
