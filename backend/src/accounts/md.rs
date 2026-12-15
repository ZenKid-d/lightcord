//! accounts::md — @mention pure helpers (plan 3.2 mentions).
//! Callers pass `known` = nicknames of CURRENT server members / DM participants only (B2):
//! a kicked user must not resolve.

/// Extract @mentions from `text` against known nicknames.
/// '@' must start a token (prev char not alphanum/_/.), longest match wins,
/// trailing sentence punctuation is not part of the nickname («@ivan.» → ivan).
pub fn extract_mentions(text: &str, known: &[String]) -> Vec<String> {
    if known.is_empty() { return Vec::new(); }
    let mut sorted: Vec<&String> = known.iter().collect();
    sorted.sort_by_key(|s| std::cmp::Reverse(s.chars().count()));
    let chars: Vec<char> = text.chars().collect();
    let mut out: Vec<String> = Vec::new();
    let mut i = 0usize;
    while i < chars.len() {
        if chars[i] == '@' {
            let prev_ok = i == 0 || {
                let p = chars[i - 1];
                !(p.is_alphanumeric() || p == '_' || p == '.')
            };
            if prev_ok {
                let rest: String = chars[i + 1..].iter().collect();
                for cand in &sorted {
                    if rest.starts_with(cand.as_str()) {
                        let end = i + 1 + cand.chars().count();
                        let next_ok = end >= chars.len() || {
                            let n = chars[end];
                            !(n.is_alphanumeric() || n == '_' || n == '-')
                        };
                        if next_ok && !out.iter().any(|x| x == *cand) {
                            out.push((*cand).clone());
                        }
                        break;
                    }
                }
            }
        }
        i += 1;
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn mention_trailing_dot_sentence() {
        let known = vec!["ivan".to_string()];
        assert_eq!(extract_mentions("Привет, @ivan.", &known), vec!["ivan".to_string()]);
    }
    #[test]
    fn mention_longest_match() {
        let known = vec!["ivan".to_string(), "ivan.petrov".to_string()];
        assert_eq!(extract_mentions("@ivan.petrov привет", &known), vec!["ivan.petrov".to_string()]);
    }
    #[test]
    fn no_mention_inside_email_or_word() {
        let known = vec!["ivan".to_string()];
        assert!(extract_mentions("mail me at ivan@example.com", &known).is_empty());
        assert!(extract_mentions("hi@ivan", &known).is_empty());
    }
    #[test]
    fn mention_requires_known_participant() {
        assert!(extract_mentions("@stranger привет", &["ivan".to_string()]).is_empty());
    }
}
