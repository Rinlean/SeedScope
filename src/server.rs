use crate::{
    find_confirmed_double_with_limits_and_threads, find_confirmed_quad_with_limits_and_threads,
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
    let (Some(start_seed), Some(count), Some(spawn_radius), Some(hut_radius), Some(threads)) = (
        parse_optional_param(query, "start_seed", 0_i64),
        query_value(query, "count").and_then(|v| v.parse::<i64>().ok()),
        parse_optional_param(query, "spawn_radius", 512.0_f64),
        parse_optional_param(query, "hut_radius", 128.0_f64),
        parse_optional_param(query, "threads", 1_usize),
    ) else {
        return invalid();
    };
    let mode = query_value(query, "mode").unwrap_or("quad");

    if count < 1
        || start_seed.checked_add(count).is_none()
        || !spawn_radius.is_finite()
        || spawn_radius <= 0.0
        || !hut_radius.is_finite()
        || hut_radius <= 0.0
        || threads == 0
    {
        return invalid();
    }

    let total_start = Instant::now();
    let body = if mode == "double" {
        let (pass1, matches) = find_confirmed_double_with_limits_and_threads(
            start_seed,
            count,
            spawn_radius,
            hut_radius,
            threads,
        );
        let elapsed = total_start.elapsed().as_secs_f64();
        format_double_json(start_seed, count, pass1.seeds_scanned, elapsed, &matches)
    } else {
        let (pass1, matches) = find_confirmed_quad_with_limits_and_threads(
            start_seed,
            count,
            spawn_radius,
            hut_radius,
            threads,
        );
        let elapsed = total_start.elapsed().as_secs_f64();
        format_quad_json(start_seed, count, pass1.seeds_scanned, elapsed, &matches)
    };
    (200, body)
}

fn parse_optional_param<T: FromStr>(query: &str, key: &str, default: T) -> Option<T> {
    match query_value(query, key) {
        Some(raw) => raw.parse::<T>().ok(),
        None => Some(default),
    }
}

fn query_value<'a>(query: &'a str, key: &str) -> Option<&'a str> {
    query.split('&').find_map(|pair| {
        let (name, value) = pair.split_once('=')?;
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
                r#"{{"seed":{},"afkX":{},"afkZ":{},"huts":[[{},{}],[{},{}]]}}"#,
                m.seed, m.afk_x, m.afk_z, m.hut1.0, m.hut1.1, m.hut2.0, m.hut2.1
            )
        })
        .collect::<Vec<_>>()
        .join(",");
    format!(
        r#"{{"startSeed":{start},"requested":{requested},"scanned":{scanned},"elapsedSeconds":{elapsed},"results":[{results}]}}"#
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
                r#"{{"seed":{},"afkX":{},"afkZ":{},"huts":[{}]}}"#,
                m.seed, m.afk_x, m.afk_z, huts
            )
        })
        .collect::<Vec<_>>()
        .join(",");
    format!(
        r#"{{"startSeed":{start},"requested":{requested},"scanned":{scanned},"elapsedSeconds":{elapsed},"results":[{results}]}}"#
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
    fn double_hut_smoke_query_finds_seed_2120_and_reports_elapsed() {
        let (status, body) = execute_search_query(
            "start_seed=0&count=10000&mode=double&spawn_radius=512&hut_radius=128&threads=2",
        );
        assert_eq!(status, 200);
        assert!(body.contains(r#""seed":2120"#), "body={body}");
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
        ];

        for query in invalid_queries {
            let (status, body) = execute_search_query(query);
            assert_eq!(status, 400, "query={query}, body={body}");
            assert_eq!(body, r#"{"error":"Invalid search parameters"}"#);
        }
    }
}
