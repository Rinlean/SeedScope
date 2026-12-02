use crate::{
    conditions::supports_search_area, find_confirmed_double_with_recipe,
    find_confirmed_quad_with_recipe, search::last_seed, HutSearchRecipe,
};
use std::{
    io::{Read, Write},
    net::{TcpListener, TcpStream},
    str::FromStr,
    time::Instant,
};

pub fn run(port: u16) -> std::io::Result<()> {
    let listener = TcpListener::bind(("127.0.0.1", port))?;
    println!("Web API listening at http://127.0.0.1:{port}/api/search");
    for stream in listener.incoming() {
        match stream {
            Ok(stream) => {
                if let Err(error) = handle(stream) {
                    eprintln!("request error: {error}");
                }
            }
            Err(error) => eprintln!("connection error: {error}"),
        }
    }
    Ok(())
}

fn handle(mut stream: TcpStream) -> std::io::Result<()> {
    let mut buffer = [0_u8; 8192];
    let size = stream.read(&mut buffer)?;
    let request = String::from_utf8_lossy(&buffer[..size]);
    let path = request
        .lines()
        .next()
        .and_then(|line| line.split_whitespace().nth(1));

    if let Some(path) = path {
        if path == "/api/health" {
            return respond(&mut stream, 200, "application/json", r#"{"ok":true}"#);
        }
        if let Some(query) = path.strip_prefix("/api/search?") {
            return search_response(&mut stream, query);
        }
    }
    respond(
        &mut stream,
        404,
        "application/json",
        r#"{"error":"Not found"}"#,
    )
}

fn search_response(stream: &mut TcpStream, query: &str) -> std::io::Result<()> {
    let (status, body) = execute_search_query(query);
    respond(stream, status, "application/json", &body)
}

fn execute_search_query(query: &str) -> (u16, String) {
    let invalid = || (400, r#"{"error":"Invalid search parameters"}"#.to_string());
    let (Some(start_seed), Some(count), Some(recipe), Some(threads)) = (
        parse_start_seed(query),
        query_value(query, "count").and_then(|v| v.parse::<i64>().ok()),
        parse_recipe(query),
        parse_optional_param(query, "threads", 1_usize),
    ) else {
        return invalid();
    };
    let mode = query_value(query, "mode").unwrap_or("quad");

    if last_seed(start_seed, count).is_none() || threads == 0 {
        return invalid();
    }

    let total_start = Instant::now();
    let body = if mode == "double" {
        let (pass1, matches) =
            find_confirmed_double_with_recipe(start_seed, count, recipe, Some(threads));
        let elapsed = total_start.elapsed().as_secs_f64();
        format_double_json(start_seed, count, pass1.seeds_scanned, elapsed, &matches)
    } else {
        let (pass1, matches) =
            find_confirmed_quad_with_recipe(start_seed, count, recipe, Some(threads));
        let elapsed = total_start.elapsed().as_secs_f64();
        format_quad_json(start_seed, count, pass1.seeds_scanned, elapsed, &matches)
    };
    (200, body)
}

fn parse_recipe(query: &str) -> Option<HutSearchRecipe> {
    let defaults = HutSearchRecipe::default();
    let target = match (
        query_value(query, "target_x"),
        query_value(query, "target_z"),
    ) {
        (None, None) => defaults.target,
        (Some(x), Some(z)) => (parse_target_coordinate(x)?, parse_target_coordinate(z)?),
        _ => return None,
    };
    let target_radius = parse_optional_param(query, "spawn_radius", defaults.target_radius)?;
    let hut_radius = parse_optional_param(query, "hut_radius", defaults.hut_radius)?;
    let center_biome = query_value(query, "center_biome")
        .map(str::parse)
        .transpose()
        .ok()?;

    supports_search_area(target, target_radius, hut_radius).then_some(HutSearchRecipe {
        target,
        target_radius,
        hut_radius,
        center_biome,
    })
}

fn parse_target_coordinate(value: &str) -> Option<f64> {
    // URLSearchParams encodes explicit plus signs, including those within exponents.
    if value.contains('%') {
        return value.replace("%2B", "+").replace("%2b", "+").parse().ok();
    }
    value.parse().ok()
}

fn parse_start_seed(query: &str) -> Option<i64> {
    let Some(value) = query_value(query, "start_seed") else {
        return Some(0);
    };
    // URLSearchParams encodes a literal plus sign.
    if let Some(digits) = value
        .strip_prefix("%2B")
        .or_else(|| value.strip_prefix("%2b"))
    {
        if digits.bytes().all(|byte| byte.is_ascii_digit()) {
            return digits.parse().ok();
        }
        return None;
    }
    value.parse().ok()
}

fn parse_optional_param<T: FromStr>(query: &str, key: &str, default: T) -> Option<T> {
    match query_value(query, key) {
        Some(raw) => raw.parse::<T>().ok(),
        None => Some(default),
    }
}

fn query_value<'a>(query: &'a str, key: &str) -> Option<&'a str> {
    query.split('&').find_map(|pair| {
        let (name, value) = pair.split_once('=').unwrap_or((pair, ""));
        (name == key).then_some(value)
    })
}

fn format_double_json(
    start: i64,
    requested: i64,
    scanned: i64,
    elapsed: f64,
    matches: &[crate::conditions::DoubleHutMatch],
) -> String {
    let results = matches
        .iter()
        .map(|m| {
            format!(
                r#"{{"seed":"{}","afkX":{},"afkZ":{},"huts":[[{},{}],[{},{}]]}}"#,
                m.seed, m.afk_x, m.afk_z, m.hut1.0, m.hut1.1, m.hut2.0, m.hut2.1
            )
        })
        .collect::<Vec<_>>()
        .join(",");
    format!(
        r#"{{"startSeed":"{start}","requested":{requested},"scanned":{scanned},"elapsedSeconds":{elapsed},"results":[{results}]}}"#
    )
}

fn format_quad_json(
    start: i64,
    requested: i64,
    scanned: i64,
    elapsed: f64,
    matches: &[crate::conditions::QuadHutMatch],
) -> String {
    let results = matches
        .iter()
        .map(|m| {
            let huts = m
                .huts
                .iter()
                .map(|(x, z)| format!("[{x},{z}]"))
                .collect::<Vec<_>>()
                .join(",");
            format!(
                r#"{{"seed":"{}","afkX":{},"afkZ":{},"huts":[{}]}}"#,
                m.seed, m.afk_x, m.afk_z, huts
            )
        })
        .collect::<Vec<_>>()
        .join(",");
    format!(
        r#"{{"startSeed":"{start}","requested":{requested},"scanned":{scanned},"elapsedSeconds":{elapsed},"results":[{results}]}}"#
    )
}

fn respond(
    stream: &mut TcpStream,
    status: u16,
    content_type: &str,
    body: &str,
) -> std::io::Result<()> {
    let reason = if status == 200 {
        "OK"
    } else if status == 400 {
        "Bad Request"
    } else {
        "Not Found"
    };
    write!(stream, "HTTP/1.1 {status} {reason}\r\nContent-Type: {content_type}\r\nAccess-Control-Allow-Origin: *\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len())
}

#[cfg(test)]
mod tests {
    use super::execute_search_query;

    #[test]
    fn off_origin_query_filters_the_center_biome() {
        let query = "start_seed=257&count=1&mode=double&target_x=4000&target_z=3920&spawn_radius=16&hut_radius=128";
        for biome in ["", "&center_biome=swamp"] {
            let (status, body) = execute_search_query(&format!("{query}{biome}"));
            assert_eq!(status, 200, "{body}");
            assert!(body.contains(r#""seed":"257""#), "{body}");
            assert!(body.contains(r#""afkX":4000,"afkZ":3920"#), "{body}");
            assert!(
                body.contains(r#""huts":[[3880,3912],[4120,3928]]"#),
                "{body}"
            );
        }
        let (status, body) = execute_search_query(&format!("{query}&center_biome=forest"));
        assert_eq!(status, 200, "{body}");
        assert!(body.contains(r#""results":[]"#), "{body}");
    }

    #[test]
    fn off_origin_query_accepts_url_encoded_target_plus_signs() {
        let query = "start_seed=257&count=1&mode=double&target_x=%2B4e%2b3&target_z=%2B3920&spawn_radius=16";
        let (status, body) = execute_search_query(query);
        assert_eq!(status, 200, "{body}");
        assert!(body.contains(r#""afkX":4000,"afkZ":3920"#), "{body}");
    }

    #[test]
    fn forest_query_selects_later_valid_pair() {
        let (status, body) =
            execute_search_query("start_seed=24469&count=1&mode=double&center_biome=forest");
        assert_eq!(status, 200, "{body}");
        assert!(body.contains(r#""seed":"24469""#), "{body}");
        assert!(body.contains(r#""afkX":488,"afkZ":24"#), "{body}");
        assert!(body.contains(r#""huts":[[376,8],[600,40]]"#), "{body}");
    }

    #[test]
    fn double_hut_smoke_query_finds_seed_2120_and_reports_elapsed() {
        let (status, body) = execute_search_query(
            "start_seed=0&count=10000&mode=double&spawn_radius=512&hut_radius=128&threads=2",
        );
        assert_eq!(status, 200);
        assert!(body.contains(r#""seed":"2120""#), "body={body}");
        assert!(body.contains(r#""afkX":-96"#), "body={body}");
        assert!(body.contains(r#""afkZ":-360"#), "body={body}");
        assert!(
            body.contains(r#""huts":[[-200,-392],[8,-328]]"#),
            "body={body}"
        );

        let elapsed_str = body
            .split(r#""elapsedSeconds":"#)
            .nth(1)
            .and_then(|rest| rest.split(',').next())
            .expect("elapsedSeconds should be present");
        let elapsed: f64 = elapsed_str
            .parse()
            .expect("elapsedSeconds should parse as f64");
        assert!(
            elapsed.is_finite() && elapsed >= 0.0 && elapsed > 0.0,
            "elapsed={elapsed}"
        );
    }

    #[test]
    fn rejects_invalid_and_missing_parameters() {
        let invalid_queries = [
            "start_seed=0&mode=double",
            "start_seed=0&count=0",
            "count=10&spawn_radius=0",
            "count=10&spawn_radius=abc",
            "count=10&hut_radius=-1",
            "count=10&hut_radius=",
            "count=10&threads=0",
            "start_seed=abc&count=10",
            "count=1&target_x=4000",
            "count=1&target_z=3920",
            "count=1&target_x=&target_z=3920",
            "count=1&target_x=NaN&target_z=0",
            "count=1&target_x=0&target_z=-inf",
            "count=1&target_x=2147483647&target_z=0",
            "count=1&target_x=0&target_z=-2147483649",
            "count=1&spawn_radius=NaN",
            "count=1&hut_radius=inf",
            "count=1&center_biome=unknown",
            "count=1&center_biome=",
        ];

        for query in invalid_queries {
            let (status, body) = execute_search_query(query);
            assert_eq!(status, 400, "query={query}, body={body}");
            assert_eq!(body, r#"{"error":"Invalid search parameters"}"#);
        }
    }
    #[test]
    fn accepts_signed_endpoints_and_rejects_overflowing_intervals() {
        for (start, count) in [(i64::MIN, 1), (i64::MAX, 1), (i64::MAX - 2, 3)] {
            let (status, body) = execute_search_query(&format!("start_seed={start}&count={count}"));
            assert_eq!(status, 200, "{body}");
            assert!(body.contains(&format!(r#""scanned":{count}"#)), "{body}");
        }
        for query in [
            "start_seed=9223372036854775807&count=2",
            "start_seed=-9223372036854775809&count=1",
            "start_seed=1e3&count=1",
            "start_seed=1.0&count=1",
            "start_seed&count=1",
            "start_seed=%2B-1&count=1",
            "count=1&spawn_radius=2147483647",
        ] {
            assert_eq!(execute_search_query(query).0, 400, "query={query}");
        }
    }
    #[test]
    fn serializes_exact_seed_strings_for_double_and_quad() {
        let seed = -9_007_199_254_754_573i64;
        let (status, body) =
            execute_search_query(&format!("start_seed={seed}&count=1&mode=double&threads=2"));
        assert_eq!(status, 200, "{body}");
        assert!(body.contains(&format!(r#""startSeed":"{seed}""#)), "{body}");
        assert!(body.contains(&format!(r#""seed":"{seed}""#)), "{body}");
        assert!(body.contains(r#""huts":[[-136,-456],[88,-424]]"#), "{body}");

        let (status, body) =
            execute_search_query("start_seed=54382&count=1&mode=quad&hut_radius=256");
        assert_eq!(status, 200, "{body}");
        assert!(body.contains(r#""startSeed":"54382""#), "{body}");
        assert!(body.contains(r#""seed":"54382""#), "{body}");
    }
    #[test]
    fn accepts_url_encoded_seed_plus_sign() {
        let (status, body) = execute_search_query("start_seed=%2b02120&count=1&mode=double");
        assert_eq!(status, 200, "{body}");
        assert!(body.contains(r#""startSeed":"2120""#), "{body}");
    }
}
