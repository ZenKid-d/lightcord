//! Pure helpers for reactions (plan 3.2): exactly one grapheme cluster,
//! UTF-8 octet length ≤ 32. Accepts 🇷🇺 👍🏽 👨‍👩‍👧 👍; rejects `ab`, `👍👍`, >32 octets.

pub fn valid_reaction_emoji(s: &str) -> bool {
    if s.is_empty() || s.len() > 32 {
        return false;
    }
    // Count grapheme clusters without a unicode-segmentation dependency:
    // a valid single reaction must not contain a second base pictograph start.
    // Heuristic used here: after stripping ZWJ sequences, skin-tone modifiers,
    // variation selectors and regional-indicator pairs, exactly one pictograph remains.
    let clusters = grapheme_clusters(s);
    clusters == 1 && s.chars().any(|c| is_pictograph_start(c))
}

fn is_pictograph_start(c: char) -> bool {
    // Broad ranges covering emoji pictographs (approximation, tested against fixtures below).
    // Regional indicators (flags) count as pictograph starts too: 🇷🇺 is a valid reaction.
    let cp = c as u32;
    (0x1F1E6..=0x1F1FF).contains(&cp)
        || (0x1F300..=0x1FAFF).contains(&cp)
        || (0x2600..=0x27BF).contains(&cp)
        || (0x2300..=0x23FF).contains(&cp)
        || (0x2194..=0x21AA).contains(&cp)
        || (0x00A9..=0x00A9).contains(&cp)
        || (0x00AE..=0x00AE).contains(&cp)
        || (0x203C..=0x203C).contains(&cp)
        || (0x2049..=0x2049).contains(&cp)
        || (0x2122..=0x2122).contains(&cp)
        || (0x2139..=0x2139).contains(&cp)
}

fn is_modifier(c: char) -> bool {
    let cp = c as u32;
    // skin tones U+1F3FB..U+1F3FF, variation selectors U+FE0F,
    // combining enclosing keycap U+20E3, ZWJ U+200D handled by caller loop.
    (0x1F3FB..=0x1F3FF).contains(&cp) || cp == 0xFE0F || cp == 0x20E3
}

fn is_regional_indicator(c: char) -> bool {
    (0x1F1E6..=0x1F1FF).contains(&(c as u32))
}

/// Approximation of grapheme-cluster counting for emoji validation:
/// ZWJ joins clusters, modifiers attach, regional indicators pair up.
pub fn grapheme_clusters(s: &str) -> usize {
    let mut clusters = 0usize;
    let mut prev_zwj = false;
    let mut ri_run = 0usize;
    for c in s.chars() {
        if c == '\u{200D}' {
            prev_zwj = true;
            continue;
        }
        if is_modifier(c) {
            prev_zwj = false;
            continue;
        }
        if is_regional_indicator(c) {
            ri_run += 1;
            if ri_run % 2 == 1 {
                clusters += 1;
            }
            prev_zwj = false;
            continue;
        }
        ri_run = 0;
        if prev_zwj {
            prev_zwj = false;
            continue; // joined into previous cluster
        }
        clusters += 1;
    }
    clusters
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn accepts_single_cluster_emojis() {
        assert!(valid_reaction_emoji("🇷🇺"));
        assert!(valid_reaction_emoji("👍🏽"));
        assert!(valid_reaction_emoji("👨‍👩‍👧"));
        assert!(valid_reaction_emoji("👍"));
        assert!(valid_reaction_emoji("❤️"));
    }
    #[test]
    fn rejects_multi_and_text() {
        assert!(!valid_reaction_emoji("ab"));
        assert!(!valid_reaction_emoji("👍👍"));
        assert!(!valid_reaction_emoji(""));
        assert!(!valid_reaction_emoji(&"👍".repeat(20))); // >32 octets and many clusters
    }
}
