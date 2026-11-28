use crate::{
    find_confirmed_double_with_limits_and_threads, find_confirmed_quad_with_limits_and_threads,
};
use std::{
    io::{Read, Write},
    net::{TcpListener, TcpStream},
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
    let start_seed: i64 = query_value(query, "start_seed")
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);
    let count: i64 = query_value(query, "count")
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);
    let spawn_radius: f64 = query_value(query, "spawn_radius")
        .and_then(|v| v.parse().ok())
        .unwrap_or(512.0);
    let hut_radius: f64 = query_value(query, "hut_radius")
        .and_then(|v| v.parse().ok())
        .unwrap_or(128.0);
    let mode = query_value(query, "mode").unwrap_or("quad");
    let threads: usize = query_value(query, "threads")
        .and_then(|v| v.parse().ok())
        .unwrap_or(1);

    if count < 1
        || start_seed.checked_add(count).is_none()
        || !spawn_radius.is_finite()
        || spawn_radius <= 0.0
        || !hut_radius.is_finite()
        || hut_radius <= 0.0
        || threads == 0
    {
        return respond(
            stream,
            400,
            "application/json",
            r#"{"error":"Invalid search parameters"}"#,
        );
    }

    let body = if mode == "double" {
        let (pass1, matches) = find_confirmed_double_with_limits_and_threads(
            start_seed,
            count,
            spawn_radius,
            hut_radius,
            threads,
        );
        format_double_json(
            start_seed,
            count,
            pass1.seeds_scanned,
            pass1.elapsed.as_secs_f64(),
            &matches,
        )
    } else {
        let (pass1, matches) = find_confirmed_quad_with_limits_and_threads(
            start_seed,
            count,
            spawn_radius,
            hut_radius,
            threads,
        );
        format_quad_json(
            start_seed,
            count,
            pass1.seeds_scanned,
            pass1.elapsed.as_secs_f64(),
            &matches,
        )
    };
    respond(stream, 200, "application/json", &body)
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
