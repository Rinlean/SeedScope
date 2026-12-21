use crate::{
    biome::{
        BiomeDiversityFilter, BiomeMapRequest, BiomeOracle, CenterBiome, JavaVersion,
        NearbyBiomeFilter, StructureClusterFilter, StructureCountFilter, StructureMapRequest,
        VillageCountFilter,
    },
    conditions::{supports_search_area, CoordinateDimension},
    jobs::{JobMatches, JobMode, JobRecipe, SearchJob},
    search::last_seed,
    spawn::EstimatedSpawnRecipe,
    structures::OverworldStructure,
    GeneralRecipe, HutSearchRecipe, SearchFilters,
};
use std::{
    io::{Read, Write},
    net::{TcpListener, TcpStream},
    str::FromStr,
    time::{Duration, Instant},
};

const BATCH_SIZE: i64 = 50_000;
const SPAWN_BATCH_SIZE: i64 = 5_000;
const BIOME_GRID_BATCH_SIZE: i64 = 100;
const FORTRESS_SURROUND_BATCH_SIZE: i64 = 16;
// No geometry prefilter. Even spawn estimates may run for every seed.
const GENERAL_BATCH_SIZE: i64 = 100;

pub fn run(port: u16) -> std::io::Result<()> {
    let listener = TcpListener::bind(("127.0.0.1", port))?;
    let port = listener.local_addr()?.port();
    let mut jobs = LoopbackJobs::new(BATCH_SIZE);
    println!("Open SeedScope at http://127.0.0.1:{port}/app/");
    for stream in listener.incoming() {
        match stream {
            Ok(stream) => {
                if let Err(error) = handle(stream, &mut jobs) {
                    eprintln!("request error: {error}");
                }
            }
            Err(error) => eprintln!("connection error: {error}"),
        }
    }
    Ok(())
}

fn read_headers(mut input: impl Read, buffer: &mut [u8]) -> std::io::Result<Option<usize>> {
    let mut n: usize = 0;
    while n < buffer.len() {
        let start = n.saturating_sub(3);
        match input.read(&mut buffer[n..]) {
            Ok(0) => break,
            Ok(read) => n += read,
            Err(e)
                if matches!(
                    e.kind(),
                    std::io::ErrorKind::TimedOut | std::io::ErrorKind::WouldBlock
                ) =>
            {
                break
            }
            Err(e) => return Err(e),
        }
        if buffer[start..n].windows(4).any(|w| w == b"\r\n\r\n") {
            return Ok(Some(n));
        }
    }
    Ok(None)
}
fn handle(mut stream: TcpStream, jobs: &mut LoopbackJobs) -> std::io::Result<()> {
    stream.set_read_timeout(Some(Duration::from_secs(5)))?;
    let mut buffer = [0u8; 16384];
    let Some(size) = read_headers(&mut stream, &mut buffer)? else {
        return respond(
            &mut stream,
            400,
            "application/json",
            r#"{"error":"Incomplete or oversized headers"}"#,
        );
    };
    let request = String::from_utf8_lossy(&buffer[..size]);
    let mut lines = request.lines();
    let mut request_line = lines.next().unwrap_or_default().split_whitespace();
    let method = request_line.next();
    if let Some(path) = request_line.next() {
        if method == Some("GET") {
            let asset_path = path.split('?').next().unwrap_or_default();
            if asset_path == "/" {
                return stream.write_all(
                    b"HTTP/1.1 302 Found\r\nLocation: /app/\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                );
            }
            if let Some((content_type, body)) = bundled_asset(asset_path) {
                return respond(&mut stream, 200, content_type, body);
            }
        }
        if path == "/api/health" {
            return respond(&mut stream, 200, "application/json", r#"{"ok":true}"#);
        }
        if let Some(query) = path.strip_prefix("/api/search?") {
            return search_response(&mut stream, query);
        }
        if method == Some("GET") {
            if let Some(query) = path
                .strip_prefix("/api/areas?")
                .or_else(|| (path == "/api/areas").then_some(""))
            {
                let body = parse_search(query).ok().and_then(|p| {
                    if p.mode != JobMode::General || p.count != 1 {
                        return None;
                    }
                    crate::recipe::inspect_areas(
                        p.start_seed,
                        p.version,
                        p.recipe.target()?,
                        &p.rows,
                    )
                });
                return match body {
                    Some(json) => respond(&mut stream, 200, "application/json", &json),
                    None => respond(
                        &mut stream,
                        400,
                        "application/json",
                        r#"{"error":"Invalid area request"}"#,
                    ),
                };
            }
            if let Some(query) = path
                .strip_prefix("/api/inspect?")
                .or_else(|| (path == "/api/inspect").then_some(""))
            {
                let body = parse_search(query).ok().and_then(|p| {
                    if p.count != 1 {
                        return None;
                    }
                    crate::recipe::inspect_seed(p.start_seed, p.version, p.mode, p.recipe, &p.rows)
                });
                return match body {
                    Some(json) => respond(&mut stream, 200, "application/json", &json),
                    None => respond(
                        &mut stream,
                        400,
                        "application/json",
                        r#"{"error":"Invalid inspection request"}"#,
                    ),
                };
            }
            if let Some(query) = path.strip_prefix("/api/biomes?") {
                return biomes_response(&mut stream, query);
            }
            if let Some(query) = path.strip_prefix("/api/structures?") {
                return structures_response(&mut stream, query);
            }
        }
        if method == Some("POST") && path.starts_with("/api/jobs/") {
            let origin = lines.take_while(|line| !line.is_empty()).find_map(|line| {
                let (name, value) = line.split_once(':')?;
                name.eq_ignore_ascii_case("Origin").then(|| value.trim())
            });
            let (status, body) = if origin.is_some_and(|value| !is_loopback_origin(value)) {
                (
                    403,
                    r#"{"error":"Search jobs require a loopback origin"}"#.into(),
                )
            } else if let Some(query) = path.strip_prefix("/api/jobs/start?") {
                jobs.start(query)
            } else if let Some(query) = path.strip_prefix("/api/jobs/batch?") {
                jobs.batch(query)
            } else {
                (404, r#"{"error":"Not found"}"#.into())
            };
            return respond(&mut stream, status, "application/json", &body);
        }
    }
    respond(
        &mut stream,
        404,
        "application/json",
        r#"{"error":"Not found"}"#,
    )
}

fn bundled_asset(path: &str) -> Option<(&'static str, &'static str)> {
    const JAVASCRIPT: &str = "text/javascript; charset=utf-8";
    Some(match path {
        "/app/" => (
            "text/html; charset=utf-8",
            include_str!("../web/index.html"),
        ),
        "/app/styles.css" => ("text/css; charset=utf-8", include_str!("../web/styles.css")),
        "/app/wasm-abi.mjs" => (JAVASCRIPT, include_str!("../web/wasm-abi.mjs")),
        "/app/workshop-art.js" => (JAVASCRIPT, include_str!("../web/workshop-art.js")),
        "/app/workshop.js" => (JAVASCRIPT, include_str!("../web/workshop.js")),
        "/app/app.js" => (JAVASCRIPT, include_str!("../web/app.js")),
        "/app/coordinate-plot.mjs" => (JAVASCRIPT, include_str!("../web/coordinate-plot.mjs")),
        "/app/search-runner.mjs" => (JAVASCRIPT, include_str!("../web/search-runner.mjs")),
        _ => return None,
    })
}

fn is_loopback_origin(origin: &str) -> bool {
    let Some((scheme, authority)) = origin.split_once("://") else {
        return false;
    };
    let (host, port) = authority.split_once(':').unwrap_or((authority, "80"));
    matches!(scheme, "http" | "https")
        && matches!(host, "localhost" | "127.0.0.1")
        && port.parse::<u16>().is_ok()
}

struct LoopbackJobs {
    batch_size: i64,
    active: Option<LoopbackJob>,
}

struct LoopbackJob {
    id: String,
    start_query: String,
    search: SearchJob,
    threads: usize,
    projected_target: Option<(f64, f64)>,
    last_batch: Option<(i64, String)>,
}

impl LoopbackJobs {
    fn new(batch_size: i64) -> Self {
        Self {
            batch_size,
            active: None,
        }
    }

    fn start(&mut self, query: &str) -> (u16, String) {
        let params = match parse_search(query) {
            Ok(p) => p,
            Err(e) => return invalid_conditions(e),
        };
        let Some(id) = parse_job_id(query) else {
            return invalid_job_request();
        };
        if let Some(job) = self.active.as_ref().filter(|job| job.id == id) {
            return if job.start_query == query {
                (200, "{}".into())
            } else {
                (
                    409,
                    r#"{"error":"Search job ID already has a recipe"}"#.into(),
                )
            };
        }
        let batch_size = match params.recipe {
            JobRecipe::General(_) => self.batch_size.min(GENERAL_BATCH_SIZE),
            JobRecipe::Fixed { .. } => self.batch_size,
            JobRecipe::EstimatedSpawn(_) => self.batch_size.min(SPAWN_BATCH_SIZE),
        };
        let batch_size = if params.rows.iter().any(|row| {
            matches!(row, crate::Condition::Count(f) if f.surround.is_some())
        }) {
            batch_size.min(FORTRESS_SURROUND_BATCH_SIZE)
        } else if params.rows.iter().any(|row| {
            matches!(
                row,
                crate::Condition::Nearby { .. }
                    | crate::Condition::Diversity { .. }
                    | crate::Condition::Patch { .. }
                    | crate::Condition::Island { .. }
                    | crate::Condition::Elevation { .. }
                    | crate::Condition::Flatness { .. }
            )
        }) {
            batch_size.min(BIOME_GRID_BATCH_SIZE)
        } else {
            batch_size
        };
        let Ok(search) = params.job(batch_size) else {
            return invalid_job_request();
        };
        self.active = Some(LoopbackJob {
            id: id.into(),
            start_query: query.into(),
            search,
            threads: params.threads,
            projected_target: params.projected_target,
            last_batch: None,
        });
        (200, "{}".into())
    }

    fn batch(&mut self, query: &str) -> (u16, String) {
        let (Some(id), Some(offset)) = (
            parse_job_id(query),
            query_value(query, "offset")
                .and_then(|v| v.parse::<i64>().ok())
                .filter(|&v| v >= 0),
        ) else {
            return invalid_job_request();
        };
        let Some(job) = self.active.as_mut().filter(|job| job.id == id) else {
            return (409, r#"{"error":"Search job is no longer active"}"#.into());
        };
        if let Some((_, body)) = job.last_batch.as_ref().filter(|(last, _)| *last == offset) {
            return (200, body.clone());
        }
        let progress = job.search.progress();
        if offset != progress.scanned || progress.is_complete() {
            return (
                409,
                r#"{"error":"Search batch offset is out of date"}"#.into(),
            );
        }

        let started = Instant::now();
        let batch = job.search.run_next_batch(Some(job.threads)).unwrap();
        let elapsed = started.elapsed().as_secs_f64();
        let results = format_results(batch.matches, job.projected_target);
        let next = batch
            .progress
            .next_seed
            .map_or_else(|| "null".into(), |seed| format!(r#""{seed}""#));
        let body = format!(
            r#"{{"startSeed":"{}","requested":{},"scanned":{},"elapsedSeconds":{elapsed},"nextSeed":{next},"results":[{results}]}}"#,
            batch.start_seed, batch.progress.total, batch.progress.scanned,
        );
        // Cache the completed response before writing to the socket, which can fail.
        job.last_batch = Some((offset, body.clone()));
        (200, body)
    }
}

fn parse_job_id(query: &str) -> Option<&str> {
    query_value(query, "job").filter(|id| {
        id.len() == 32
            && id
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    })
}

fn invalid_job_request() -> (u16, String) {
    (400, r#"{"error":"Invalid search job parameters"}"#.into())
}

fn search_response(stream: &mut TcpStream, query: &str) -> std::io::Result<()> {
    let (status, body) = execute_search_query(query);
    respond(stream, status, "application/json", &body)
}

fn biomes_response(stream: &mut TcpStream, query: &str) -> std::io::Result<()> {
    let (status, content_type, body) = execute_biomes_query(query);
    respond_bytes(stream, status, content_type, &body)
}

fn structures_response(stream: &mut TcpStream, query: &str) -> std::io::Result<()> {
    let (status, body) = execute_structures_query(query);
    respond(stream, status, "application/json", &body)
}

fn execute_structures_query(query: &str) -> (u16, String) {
    let invalid = || {
        (
            400,
            r#"{"error":"Invalid structure map parameters"}"#.into(),
        )
    };
    let Some((seed, version, request)) = parse_structures_query(query) else {
        return invalid();
    };
    let mut oracle = BiomeOracle::for_java_version(version);
    let pins = oracle.sample_structures(seed, request);
    let mut entries = String::with_capacity(pins.len() * 44);
    for (index, pin) in pins.iter().enumerate() {
        if index > 0 {
            entries.push(',');
        }
        entries.push_str(&format!(
            r#"{{"kind":"{}","x":{},"z":{}}}"#,
            pin.structure.as_str(),
            pin.x,
            pin.z
        ));
    }
    (
        200,
        format!(r#"{{"seed":"{seed}","version":"{version}","structures":[{entries}]}}"#),
    )
}

fn map_dimension(query: &str) -> Option<(crate::biome::Dimension, i16)> {
    use crate::biome::Dimension;
    let d = match single_query_value(query, "dimension")?.unwrap_or("overworld") {
        "overworld" => Dimension::Overworld,
        "nether" => Dimension::Nether,
        _ => return None,
    };
    let y = single_query_value(query, "y")?
        .unwrap_or("64")
        .parse::<i16>()
        .ok()?;
    d.valid_y(y.into()).then_some((d, y))
}
fn parse_structures_query(query: &str) -> Option<(i64, JavaVersion, StructureMapRequest)> {
    if query.split('&').any(|pair| {
        pair.split_once('=')
            .map_or(pair, |(key, _)| key)
            .contains('%')
    }) {
        return None;
    }
    let seed = parse_signed_i64_value(single_query_value(query, "seed")??)?;
    let version = match single_query_value(query, "version")? {
        Some(raw) => raw.parse::<JavaVersion>().ok()?,
        None => JavaVersion::default(),
    };
    let min_x = parse_signed_i32_value(single_query_value(query, "min_x")??)?;
    let max_x = parse_signed_i32_value(single_query_value(query, "max_x")??)?;
    let min_z = parse_signed_i32_value(single_query_value(query, "min_z")??)?;
    let max_z = parse_signed_i32_value(single_query_value(query, "max_z")??)?;
    let (dimension, _) = map_dimension(query)?;
    let structure_mask = match single_query_value(query, "structures")? {
        Some(raw) => parse_structures_mask(raw)?,
        None => dimension.mask(),
    };
    let request =
        StructureMapRequest::in_dimension(dimension, structure_mask, min_x, max_x, min_z, max_z)?;
    Some((seed, version, request))
}

fn parse_structures_mask(raw: &str) -> Option<u32> {
    if raw.is_empty() {
        return None;
    }
    let decoded = raw.replace("%2C", ",").replace("%2c", ",");
    let mut mask = 0_u32;
    for token in decoded.split(',') {
        let structure = token.parse::<OverworldStructure>().ok()?;
        let bit = StructureMapRequest::mask_for(structure);
        if (mask & bit) != 0 {
            return None;
        }
        mask |= bit;
    }
    (mask != 0).then_some(mask)
}

fn execute_biomes_query(query: &str) -> (u16, &'static str, Vec<u8>) {
    let invalid = || {
        (
            400,
            "application/json",
            br#"{"error":"Invalid biome map parameters"}"#.to_vec(),
        )
    };
    let Some((seed, version, request)) = parse_biomes_query(query) else {
        return invalid();
    };
    let mut oracle = BiomeOracle::for_java_version(version);
    let biomes = oracle.sample_biome_grid(seed, request);
    (200, "application/octet-stream", biomes)
}

fn parse_biomes_query(query: &str) -> Option<(i64, JavaVersion, BiomeMapRequest)> {
    if query.split('&').any(|pair| {
        pair.split_once('=')
            .map_or(pair, |(key, _)| key)
            .contains('%')
    }) {
        return None;
    }
    let seed = parse_signed_i64_value(single_query_value(query, "seed")??)?;
    let version = match single_query_value(query, "version")? {
        Some(raw) => raw.parse::<JavaVersion>().ok()?,
        None => JavaVersion::default(),
    };
    let scale = match single_query_value(query, "scale")? {
        Some(raw) => raw.parse::<u16>().ok()?,
        None => 4,
    };
    let origin_x = parse_signed_i32_value(single_query_value(query, "x")??)?;
    let origin_z = parse_signed_i32_value(single_query_value(query, "z")??)?;
    let width = single_query_value(query, "width")??.parse::<u16>().ok()?;
    let height = single_query_value(query, "height")??.parse::<u16>().ok()?;
    let (dimension, y) = map_dimension(query)?;
    let request =
        BiomeMapRequest::new(scale, origin_x, origin_z, width, height)?.at(dimension, y)?;
    Some((seed, version, request))
}

fn parse_signed_i64_value(value: &str) -> Option<i64> {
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

fn parse_signed_i32_value(value: &str) -> Option<i32> {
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

fn execute_search_query(query: &str) -> (u16, String) {
    let invalid = || (400, r#"{"error":"Invalid search parameters"}"#.into());
    let params = match parse_search(query) {
        Ok(p) => p,
        Err(e) => return invalid_conditions(e),
    };
    // General recipes can match every seed. Bound intermediate result vectors.
    let batch_size = if params.mode == JobMode::General {
        params.count.min(BATCH_SIZE)
    } else {
        params.count
    };
    let Ok(mut search) = params.job(batch_size) else {
        return invalid();
    };

    let total_start = Instant::now();
    let mut results = String::new();
    while let Some(batch) = search.run_next_batch(Some(params.threads)) {
        let rows = format_results(batch.matches, params.projected_target);
        if !rows.is_empty() && !results.is_empty() {
            results.push(',');
        }
        results.push_str(&rows);
    }
    let elapsed = total_start.elapsed().as_secs_f64();
    let start_seed = params.start_seed;
    let count = params.count;
    let scanned = search.progress().scanned;
    let body = format!(
        r#"{{"startSeed":"{start_seed}","requested":{count},"scanned":{scanned},"elapsedSeconds":{elapsed},"results":[{results}]}}"#
    );
    (200, body)
}

struct SearchParameters {
    start_seed: i64,
    count: i64,
    recipe: JobRecipe,
    rows: Vec<crate::Condition>,
    projected_target: Option<(f64, f64)>,
    threads: usize,
    mode: JobMode,
    version: JavaVersion,
}

impl SearchParameters {
    fn job(&self, batch_size: i64) -> Result<SearchJob, crate::jobs::JobError> {
        SearchJob::new_with_conditions(
            self.start_seed,
            self.count,
            batch_size,
            self.recipe,
            self.rows.clone(),
            self.mode,
            self.version,
        )
    }
}

fn invalid_conditions(error: String) -> (u16, String) {
    (400, serde_json::json!({"error":error}).to_string())
}

fn decode_value(value: &str) -> Option<String> {
    let mut bytes = value.bytes();
    let mut decoded = Vec::new();
    while let Some(b) = bytes.next() {
        decoded.push(match b {
            b'%' => {
                let hi = (bytes.next()? as char).to_digit(16)?;
                let lo = (bytes.next()? as char).to_digit(16)?;
                (hi * 16 + lo) as u8
            }
            b'+' => b' ',
            _ => b,
        });
    }
    String::from_utf8(decoded).ok()
}

fn parse_search(query: &str) -> Result<SearchParameters, String> {
    let mut keys = std::collections::HashSet::new();
    for pair in query.split('&') {
        let key = pair.split_once('=').map_or(pair, |(k, _)| k);
        if !keys.insert(key) || (key.starts_with("conditions_") && key != "conditions_v1") {
            return Err("Duplicate query key or unsupported conditions version".into());
        }
    }
    let mut params = parse_parameters(query).ok_or("Invalid search parameters")?;
    if let Some(value) = query_value(query, "conditions_v1") {
        if !params.rows.is_empty() {
            return Err("Cannot mix conditions_v1 with legacy filters".into());
        }
        let json = decode_value(value).ok_or("Invalid conditions_v1 encoding")?;
        params.rows = crate::parse_conditions_v1(&json, params.version)?;
    }
    crate::validate_conditions(
        &params.rows,
        params.recipe.target(),
        params.mode == JobMode::General,
        params.version,
    )?;
    Ok(params)
}

fn parse_parameters(query: &str) -> Option<SearchParameters> {
    if query.split('&').any(|pair| {
        pair.split_once('=')
            .map_or(pair, |(key, _)| key)
            .contains('%')
    }) {
        return None;
    }
    let start_seed = parse_start_seed(query)?;
    let count = query_value(query, "count")?.parse().ok()?;
    last_seed(start_seed, count)?;
    let threads = parse_optional_param(query, "threads", 1_usize)?;
    let version = parse_optional_param(query, "version", JavaVersion::default())?;
    let mode = match single_query_value(query, "mode")? {
        Some("general") => JobMode::General,
        Some("double") => JobMode::Double,
        Some("quad") | None => JobMode::Quad,
        _ => return None,
    };
    let (mut recipe, projected_target) = parse_recipe(query, version, mode)?;
    let nearby_biome = match (
        single_query_value(query, "nearby_biome")?,
        single_query_value(query, "nearby_biome_radius")?,
    ) {
        (None, None) => None,
        (Some(name), Some(radius)) => {
            let biome = CenterBiome::parse_for_java_version(name, version).ok()?;
            let filter = NearbyBiomeFilter::new(biome, radius.parse().ok()?)?;
            Some(filter)
        }
        _ => return None,
    };
    let village_count = match (
        single_query_value(query, "min_villages")?,
        single_query_value(query, "village_radius")?,
    ) {
        (None, None) => None,
        (Some(min_count), Some(radius)) => {
            let filter = VillageCountFilter::new(min_count.parse().ok()?, radius.parse().ok()?)?;
            Some(filter)
        }
        _ => return None,
    };
    let structure_count = match (
        single_query_value(query, "structure")?,
        single_query_value(query, "min_structures")?,
        single_query_value(query, "structure_radius")?,
    ) {
        (None, None, None) => None,
        (Some(name), Some(min_count), Some(radius)) => {
            let structure: OverworldStructure = name.parse().ok()?;
            let filter = StructureCountFilter::new(
                structure,
                min_count.parse().ok()?,
                radius.parse().ok()?,
            )?;
            Some(filter)
        }
        _ => return None,
    };
    let structure_cluster = match (
        single_query_value(query, "cluster_structure")?,
        single_query_value(query, "cluster_count")?,
        single_query_value(query, "cluster_radius")?,
        single_query_value(query, "cluster_search_radius")?,
    ) {
        (None, None, None, None) => None,
        (Some(name), Some(min_count), Some(cluster_radius), Some(search_radius)) => {
            let structure: OverworldStructure = name.parse().ok()?;
            let filter = StructureClusterFilter::new(
                structure,
                min_count.parse().ok()?,
                cluster_radius.parse().ok()?,
                search_radius.parse().ok()?,
            )?;
            Some(filter)
        }
        _ => return None,
    };
    let biome_diversity = match (
        single_query_value(query, "min_biomes")?,
        single_query_value(query, "biome_diversity_radius")?,
    ) {
        (None, None) => None,
        (Some(min_biomes), Some(radius)) => {
            let filter = BiomeDiversityFilter::new(min_biomes.parse().ok()?, radius.parse().ok()?)?;
            Some(filter)
        }
        _ => return None,
    };
    let filters = SearchFilters {
        nearby_biome,
        village_count,
        structure_count,
        structure_cluster,
        biome_diversity,
    };
    let rows = filters.conditions(recipe.take_target_biome());
    (threads > 0).then_some(SearchParameters {
        start_seed,
        count,
        recipe,
        rows,
        projected_target,
        threads,
        mode,
        version,
    })
}

fn parse_recipe(
    query: &str,
    version: JavaVersion,
    mode: JobMode,
) -> Option<(JobRecipe, Option<(f64, f64)>)> {
    if mode == JobMode::General
        && ["spawn_radius", "hut_radius", "center_biome"]
            .iter()
            .any(|key| query_value(query, key).is_some())
    {
        return None;
    }
    let defaults = HutSearchRecipe::default();
    let target_radius = parse_optional_param(query, "spawn_radius", defaults.target_radius)?;
    let hut_radius = parse_optional_param(query, "hut_radius", defaults.hut_radius)?;
    let center_biome = single_query_value(query, "center_biome")?
        .map(|name| CenterBiome::parse_for_java_version(name, version))
        .transpose()
        .ok()?;
    let target_biome = single_query_value(query, "target_biome")?
        .map(|name| CenterBiome::parse_for_java_version(name, version))
        .transpose()
        .ok()?;

    let target_x = single_query_value(query, "target_x")?;
    let target_z = single_query_value(query, "target_z")?;
    let dimension = single_query_value(query, "target_dimension")?
        .map(str::parse::<CoordinateDimension>)
        .transpose()
        .ok()?;
    match (
        single_query_value(query, "target")?,
        target_x,
        target_z,
        dimension,
    ) {
        (Some("estimated_spawn"), None, None, None) if mode == JobMode::General => Some((
            JobRecipe::General(GeneralRecipe {
                target: None,
                target_biome,
            }),
            None,
        )),
        (Some("estimated_spawn"), None, None, None) => Some((
            JobRecipe::EstimatedSpawn(EstimatedSpawnRecipe {
                target_radius,
                hut_radius,
                center_biome,
                target_biome,
            }),
            None,
        )),
        (None, x, z, dimension) => {
            let input = match (x, z, dimension) {
                (None, None, None) => defaults.target,
                (Some(x), Some(z), _) => (parse_target_coordinate(x)?, parse_target_coordinate(z)?),
                _ => return None,
            };
            let target = dimension.unwrap_or_default().project_to_overworld(input);
            let projected_target =
                (dimension == Some(CoordinateDimension::Nether)).then_some(target);
            if mode == JobMode::General {
                return Some((
                    JobRecipe::General(GeneralRecipe {
                        target: Some(target),
                        target_biome,
                    }),
                    projected_target,
                ));
            }
            supports_search_area(target, target_radius, hut_radius).then_some((
                JobRecipe::Fixed {
                    recipe: HutSearchRecipe {
                        target,
                        target_radius,
                        hut_radius,
                        center_biome,
                    },
                    target_biome,
                },
                projected_target,
            ))
        }
        _ => None,
    }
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
    parse_signed_i64_value(value)
}

fn parse_optional_param<T: FromStr>(query: &str, key: &str, default: T) -> Option<T> {
    match query_value(query, key) {
        Some(raw) => raw.parse::<T>().ok(),
        None => Some(default),
    }
}

fn query_values<'a>(query: &'a str, key: &'a str) -> impl Iterator<Item = &'a str> + 'a {
    query.split('&').filter_map(move |pair| {
        let (name, value) = pair.split_once('=').unwrap_or((pair, ""));
        (name == key).then_some(value)
    })
}

fn query_value<'a>(query: &'a str, key: &'a str) -> Option<&'a str> {
    query_values(query, key).next()
}

fn single_query_value<'a>(query: &'a str, key: &'a str) -> Option<Option<&'a str>> {
    let mut values = query_values(query, key);
    let first = values.next();
    values.next().is_none().then_some(first)
}

fn format_results(matches: JobMatches, projected_target: Option<(f64, f64)>) -> String {
    let rows: Vec<_> = match matches {
        JobMatches::General(hits) => hits
            .into_iter()
            .map(|m| {
                format!(
                    r#"{{"seed":"{}","targetX":{},"targetZ":{}}}"#,
                    m.seed, m.target.0, m.target.1
                )
            })
            .collect(),
        JobMatches::Double(hits) => hits
            .into_iter()
            .map(|m| format_match(m.seed, m.afk_x, m.afk_z, &m.hut_coords(), projected_target))
            .collect(),
        JobMatches::Quad(hits) => hits
            .into_iter()
            .map(|m| format_match(m.seed, m.afk_x, m.afk_z, &m.huts, projected_target))
            .collect(),
        JobMatches::SpawnDouble(hits) => hits
            .into_iter()
            .map(|m| {
                format_match(
                    m.hit.seed,
                    m.hit.afk_x,
                    m.hit.afk_z,
                    &m.hit.hut_coords(),
                    Some((f64::from(m.target.0), f64::from(m.target.1))),
                )
            })
            .collect(),
        JobMatches::SpawnQuad(hits) => hits
            .into_iter()
            .map(|m| {
                format_match(
                    m.hit.seed,
                    m.hit.afk_x,
                    m.hit.afk_z,
                    &m.hit.huts,
                    Some((f64::from(m.target.0), f64::from(m.target.1))),
                )
            })
            .collect(),
    };
    rows.join(",")
}

fn format_match(
    seed: i64,
    afk_x: f64,
    afk_z: f64,
    huts: &[(f64, f64)],
    target: Option<(f64, f64)>,
) -> String {
    let huts = huts
        .iter()
        .map(|(x, z)| format!("[{x},{z}]"))
        .collect::<Vec<_>>()
        .join(",");
    let target = target.map_or_else(String::new, |(x, z)| {
        format!(r#","targetX":{x},"targetZ":{z}"#)
    });
    format!(r#"{{"seed":"{seed}","afkX":{afk_x},"afkZ":{afk_z},"huts":[{huts}]{target}}}"#)
}

fn respond(
    stream: &mut TcpStream,
    status: u16,
    content_type: &str,
    body: &str,
) -> std::io::Result<()> {
    respond_bytes(stream, status, content_type, body.as_bytes())
}

fn respond_bytes(
    stream: &mut TcpStream,
    status: u16,
    content_type: &str,
    body: &[u8],
) -> std::io::Result<()> {
    let reason = match status {
        200 => "OK",
        400 => "Bad Request",
        403 => "Forbidden",
        409 => "Conflict",
        _ => "Not Found",
    };
    write!(
        stream,
        "HTTP/1.1 {status} {reason}\r\nContent-Type: {content_type}\r\nAccess-Control-Allow-Origin: *\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    )?;
    stream.write_all(body)
}

#[cfg(test)]
mod tests {
    use super::{
        bundled_asset, execute_biomes_query, execute_search_query, execute_structures_query,
        LoopbackJobs,
    };

    const JOB: &str = "0123456789abcdef0123456789abcdef";

    #[test]
    fn fragmented_and_incomplete_headers() {
        use std::io::Read;
        let mut buf = [0; 16384];
        let first = "a".repeat(9000) + "\r\n\r";
        assert_eq!(
            super::read_headers(first.as_bytes().chain(&b"\n"[..]), &mut buf).unwrap(),
            Some(9004)
        );
        assert!(super::read_headers(first.as_bytes(), &mut buf)
            .unwrap()
            .is_none());
        assert!(super::read_headers(&[1u8; 16385][..], &mut buf)
            .unwrap()
            .is_none());
    }

    #[test]
    fn composed_search_and_jobs_reject_partial_or_mixed_recipes() {
        let row = r#"{"kind":"target","biomes":["plains"]}"#;
        let mut jobs = LoopbackJobs::new(1);
        for extra in [
            format!("[{row}]&target_biome=plains"),
            format!("[{row}]&conditions_v1=[]"),
            format!("[{row}]&min_villages=1&village_radius=100"),
            format!("[{row}]&hut_radius=128"),
            "[]".into(),
            "%GG".into(),
            r#"[{"kind":"island","minimum":2,"maximum":1}]"#.into(),
            r#"[{"kind":"patch","scope":"nearby","biomes":["forest"],"minimum":1}]"#.into(),
            format!("[{row},{}]", row.replace("plains", "unknown")),
        ] {
            let query = format!("mode=general&count=1&conditions_v1={extra}");
            for (status, body) in [
                execute_search_query(&query),
                jobs.start(&format!("job={JOB}&{query}")),
            ] {
                assert_eq!(status, 400, "{query}");
                if extra.contains("unknown") {
                    assert!(body.contains("row 2"));
                }
            }
        }
    }
    #[test]
    fn general_rejects_empty_incomplete_and_hut_only_requests() {
        for extra in [
            "",
            "&nearby_biome=forest",
            "&target_biome=forest&spawn_radius=512",
            "&target_biome=forest&hut_radius=128",
            "&target_biome=forest&center_biome=forest",
            "&target_biome=forest&mode=double",
            "&target_biome=forest&target_x=nan&target_z=0",
            "&min_villages=1&village_radius=512&target_x=2147483647&target_z=0",
        ] {
            let query = format!("mode=general&count=1{extra}");
            assert_eq!(execute_search_query(&query).0, 400, "{query}");
            let mut jobs = LoopbackJobs::new(100);
            assert_eq!(jobs.start(&format!("job={JOB}&{query}")).0, 400, "{query}");
        }
    }

    #[test]
    fn general_rows_keep_exact_seeds_and_resolved_targets_without_hut_data() {
        for (query, expected) in [
            (r#"start_seed=945&target_x=-0.1875&target_z=-0.0625&target_dimension=nether&conditions_v1=[{"kind":"island","minimum":29,"maximum":30},{"kind":"patch","scope":"target","biomes":["snowy_beach"],"minimum":11}]"#,
             r#"{"seed":"945","targetX":-1.5,"targetZ":-0.5}"#),
            ("start_seed=9223372036854775807&min_villages=1&village_radius=1024",
             r#"{"seed":"9223372036854775807","targetX":0,"targetZ":0}"#),
            ("start_seed=257&target_x=500&target_z=490&target_dimension=nether&target_biome=swamp",
             r#"{"seed":"257","targetX":4000,"targetZ":3920}"#),
            ("start_seed=0&target=estimated_spawn&min_villages=1&village_radius=1024",
             r#"{"seed":"0","targetX":-24,"targetZ":8}"#),
        ] {
            let (status, body) = execute_search_query(&format!("count=1&mode=general&{query}"));
            assert_eq!(status, 200);
            assert!(body.contains(expected), "{body}");
        }
    }

    #[test]
    fn hut_area_jobs_limit_sampling_batches() {
        let mut jobs = LoopbackJobs::new(500);
        let query =
            r#"mode=double&count=101&conditions_v1=[{"kind":"island","minimum":1,"maximum":255}]"#;
        assert_eq!(jobs.start(&format!("job={JOB}&{query}")).0, 200);
        let (status, body) = jobs.batch(&format!("job={JOB}&offset=0"));
        assert_eq!(status, 200);
        assert!(body.contains(r#""scanned":100"#), "{body}");
    }

    #[test]
    fn general_jobs_retry_and_continue_dense_batches_in_order() {
        let query = r#"mode=general&count=5&target=estimated_spawn&conditions_v1=%5B{"kind":"count","structure":"village","minimum":1,"radius":1024},{"kind":"count","structure":"village","minimum":1,"radius":2048}%5D"#;
        let mut jobs = LoopbackJobs::new(2);
        assert_eq!(jobs.start(&format!("job={JOB}&{query}")).0, 200);
        let mut rows = Vec::new();
        for offset in [0, 2, 4] {
            let request = format!("job={JOB}&offset={offset}");
            let response = jobs.batch(&request);
            assert_eq!(response.0, 200);
            assert_eq!(jobs.batch(&request), response);
            let (_, results) = response.1.split_once(r#""results":["#).unwrap();
            rows.push(results.strip_suffix("]}").unwrap().to_owned());
        }
        let (status, body) = execute_search_query(query);
        assert_eq!(status, 200);
        assert_eq!(body.matches(r#""seed":"#).count(), 5);
        assert!(body.ends_with(&format!(r#""results":[{}]}}"#, rows.join(","))));
    }

    #[test]
    fn nearby_biome_api_rejects_incomplete_or_invalid_pairs() {
        for suffix in [
            "nearby_biome=plains",
            "nearby_biome_radius=85",
            "nearby_biome=&nearby_biome_radius=85",
            "nearby_biome=plains&nearby_biome_radius=85&nearby_biome_radius=85",
            "nearby_biome=plains&nearby_biome=forest&nearby_biome_radius=85",
            "nearby_biome=plains&nearby_biome_radius=0",
            "nearby_biome=plains&nearby_biome_radius=129",
            "nearby_biome=plains&nearby_biome_radius=84.5",
            "nearby_biome=pale_garden&nearby_biome_radius=85&version=1.21.1",
            "nearby_biome=plains&nearby_biome_radius=85&target_x=-2147483640&target_z=0&spawn_radius=1&hut_radius=1",
        ] {
            let query = format!("count=1&{suffix}");
            assert_eq!(execute_search_query(&query).0, 400, "{query}");
            let mut jobs = LoopbackJobs::new(1);
            assert_eq!(jobs.start(&format!("job={JOB}&{query}")).0, 400, "{query}");
        }
    }

    #[test]
    fn nearby_biome_api_matches_the_radius_at_fixed_and_projected_targets() {
        for version in ["1.21.1", "1.21.4"] {
            let base = format!("count=1&start_seed=257&mode=double&spawn_radius=16&center_biome=swamp&nearby_biome=plains&version={version}");
            for target in [
                "target_x=4000&target_z=3920",
                "target_x=500&target_z=490&target_dimension=nether",
            ] {
                for (radius, matched) in [(84, false), (85, true)] {
                    let query = format!("{base}&{target}&nearby_biome_radius={radius}");
                    let (status, one_shot) = execute_search_query(&query);
                    assert_eq!(status, 200, "{one_shot}");
                    assert_eq!(!result_entries(&one_shot).is_empty(), matched, "{query}");
                    if matched {
                        assert!(one_shot.contains(r#""seed":"257","afkX":4000,"afkZ":3920"#));
                    }
                    let mut jobs = LoopbackJobs::new(1);
                    assert_eq!(jobs.start(&format!("job={JOB}&{query}")).0, 200);
                    let (status, batch) = jobs.batch(&format!("job={JOB}&offset=0"));
                    assert_eq!(status, 200);
                    assert_eq!(result_entries(&batch), result_entries(&one_shot));
                }
            }
        }
        let base = "count=1&start_seed=54382&mode=quad&spawn_radius=120&hut_radius=256&center_biome=swamp&nearby_biome=plains&nearby_biome_radius=1";
        let fixed = execute_search_query(&format!("{base}&target_x=-184.5&target_z=364.25"));
        let nether = execute_search_query(&format!(
            "{base}&target_x=-23.0625&target_z=45.53125&target_dimension=nether"
        ));
        assert_eq!((fixed.0, nether.0), (200, 200));
        assert!(!result_entries(&fixed.1).is_empty());
        // Projected requests include the evaluated target in addition to the same result.
        let projected = result_entries(&nether.1);
        assert!(
            projected.contains(r#""targetX":-184.5,"targetZ":364.25"#),
            "{projected}"
        );
        assert_eq!(
            projected.replace(r#","targetX":-184.5,"targetZ":364.25"#, ""),
            result_entries(&fixed.1)
        );
    }

    #[test]
    fn nearby_biome_job_keeps_recipe_and_replays_completed_batches() {
        let base = "count=201&start_seed=157&mode=double&target_x=4000&target_z=3920&spawn_radius=16&nearby_biome=plains";
        for (radius, matched) in [(84, false), (85, true)] {
            let query = format!("{base}&nearby_biome_radius={radius}");
            let (status, one_shot) = execute_search_query(&query);
            assert_eq!(status, 200);
            assert_eq!(one_shot.contains(r#""seed":"257""#), matched);
            let mut jobs = LoopbackJobs::new(50_000);
            assert_eq!(jobs.start(&format!("job={JOB}&{query}")).0, 200);
            let mut results = Vec::new();
            for (offset, scanned) in [(0, 100), (100, 200), (200, 201)] {
                let request = format!("job={JOB}&offset={offset}");
                let batch = jobs.batch(&request);
                assert_eq!(batch.0, 200, "{batch:?}");
                assert!(batch.1.contains(&format!(r#""scanned":{scanned},"#)));
                assert_eq!(jobs.batch(&request), batch);
                let entries = result_entries(&batch.1);
                if offset == 0 {
                    assert!(entries.is_empty(), "{entries}");
                }
                if offset == 100 {
                    assert_eq!(entries.contains(r#""seed":"257""#), matched);
                }
                if !entries.is_empty() {
                    results.push(entries.to_owned());
                }
            }
            assert_eq!(results.join(","), result_entries(&one_shot));
        }
    }

    #[test]
    fn target_biome_is_independent_of_the_afk_center_biome() {
        let query = "start_seed=24469&count=1&mode=double&center_biome=forest";
        let ocean = format!("{query}&target_biome=ocean");
        let (status, body) = execute_search_query(&ocean);
        assert_eq!(status, 200, "{body}");
        assert!(body.contains(r#""afkX":488,"afkZ":24"#), "{body}");
        let (status, rejected) = execute_search_query(&format!("{query}&target_biome=forest"));
        assert_eq!(status, 200, "{rejected}");
        assert!(result_entries(&rejected).is_empty(), "{rejected}");

        let mut jobs = LoopbackJobs::new(1);
        assert_eq!(jobs.start(&format!("job={JOB}&{ocean}")).0, 200);
        assert_eq!(
            jobs.start(&format!("job={JOB}&{query}&target_biome=forest"))
                .0,
            409
        );
        let (_, batch) = jobs.batch(&format!("job={JOB}&offset=0"));
        assert_eq!(result_entries(&batch), result_entries(&body));
    }

    #[test]
    fn target_biome_checks_the_projected_point_and_validates_the_profile() {
        let query = "start_seed=257&count=1&mode=double&target_x=500&target_z=490&target_dimension=nether&spawn_radius=16";
        let (status, accepted) = execute_search_query(&format!("{query}&target_biome=swamp"));
        assert_eq!(status, 200, "{accepted}");
        assert!(accepted.contains(r#""seed":"257""#), "{accepted}");
        let (status, rejected) = execute_search_query(&format!("{query}&target_biome=forest"));
        assert_eq!(status, 200, "{rejected}");
        assert!(result_entries(&rejected).is_empty(), "{rejected}");
        for invalid in [
            "count=1&target_biome=",
            "count=1&target_biome=unknown",
            "count=1&version=1.21.1&target_biome=pale_garden",
            "count=1&target_biome=forest&target_biome=swamp",
        ] {
            assert_eq!(execute_search_query(invalid).0, 400, "{invalid}");
        }
    }

    #[test]
    fn target_biome_checks_the_estimate_instead_of_the_wide_origin() {
        let query = "start_seed=2491&count=1&mode=double&target=estimated_spawn&center_biome=swamp";
        let (status, accepted) =
            execute_search_query(&format!("{query}&target_biome=birch_forest"));
        assert_eq!(status, 200, "{accepted}");
        assert!(accepted.contains(r#""seed":"2491""#), "{accepted}");
        assert!(
            accepted.contains(r#""targetX":536,"targetZ":392"#),
            "{accepted}"
        );
        for wrong in ["ocean", "swamp"] {
            let (status, rejected) = execute_search_query(&format!("{query}&target_biome={wrong}"));
            assert_eq!(status, 200, "{rejected}");
            assert!(result_entries(&rejected).is_empty(), "{rejected}");
        }
    }

    #[test]
    fn nether_custom_target_projects_to_the_same_overworld_recipe() {
        for (inputs, expected, seed) in [
            (
                "target_x=500&target_z=490&spawn_radius=16",
                (4000, 3920),
                257,
            ),
            (
                "target_x=-12&target_z=-44.75&spawn_radius=2",
                (-96, -358),
                2120,
            ),
        ] {
            let query =
                format!("start_seed={seed}&count=1&mode=double&{inputs}&target_dimension=nether");
            let (status, projected) = execute_search_query(&query);
            let target = format!(r#","targetX":{},"targetZ":{}"#, expected.0, expected.1);
            assert_eq!(status, 200, "{projected}");
            assert!(projected.contains(&target), "{projected}");
            let (_, direct) = execute_search_query(&format!(
                "start_seed={seed}&count=1&mode=double&target_x={}&target_z={}&{}",
                expected.0,
                expected.1,
                inputs.rsplit('&').next().unwrap(),
            ));
            assert_eq!(
                result_entries(&projected).replace(&target, ""),
                result_entries(&direct)
            );
            let mut jobs = LoopbackJobs::new(1);
            assert_eq!(jobs.start(&format!("job={JOB}&{query}")).0, 200);
            let (status, batch) = jobs.batch(&format!("job={JOB}&offset=0"));
            assert_eq!(status, 200, "{batch}");
            assert_eq!(result_entries(&batch), result_entries(&projected));
        }
    }

    #[test]
    fn rejects_invalid_nether_coordinate_requests() {
        for invalid in [
            "count=1&target_dimension=nether",
            "count=1&target_dimension=nether&target_x=1",
            "count=1&target=estimated_spawn&target_dimension=nether",
            "count=1&target_x=0&target_z=0&target_dimension=end",
            "count=1&target_x=500&target_x=268435456&target_z=490&target_dimension=nether",
            "count=1&target_x=500&target_z=490&target_dimension=nether&center_biome=swamp&center_biome=forest",
            "count=1&target_x=0&target_z=0&target_dimension=nether&target_dimension=overworld",
            "count=1&target_x=268435456&target_z=0&target_dimension=nether",
            "count=1&target_x=-1e308&target_z=0&target_dimension=nether",
        ] {
            assert_eq!(execute_search_query(invalid).0, 400, "{invalid}");
        }
    }

    #[test]
    fn samples_a_fractional_nether_projection_at_floored_overworld_coordinates() {
        let query = "start_seed=54382&count=1&mode=quad&target_x=-23.0625&target_z=45.53125&target_dimension=nether&spawn_radius=120&hut_radius=256&center_biome=swamp";
        let (status, accepted) = execute_search_query(&format!("{query}&target_biome=plains"));
        assert_eq!(status, 200);
        assert!(
            accepted.contains(r#""targetX":-184.5,"targetZ":364.25"#),
            "{accepted}"
        );
        let (status, rejected) = execute_search_query(&format!("{query}&target_biome=swamp"));
        assert_eq!(status, 200);
        assert!(result_entries(&rejected).is_empty(), "{rejected}");
    }

    #[test]
    fn estimated_spawn_uses_each_seeds_target_and_replays_it() {
        let (_, distinct) =
            execute_search_query("start_seed=2491&count=76&mode=double&target=estimated_spawn");
        for (seed, target) in [
            (2491, r#""targetX":536,"targetZ":392"#),
            (2566, r#""targetX":8,"targetZ":-8"#),
        ] {
            let (_, row) = distinct.split_once(&format!(r#""seed":"{seed}""#)).unwrap();
            assert!(row.split('}').next().unwrap().contains(target), "{row}");
        }
        let query = "start_seed=1304&count=3&mode=double&target=estimated_spawn";
        let (status, one_shot) = execute_search_query(query);
        assert_eq!(status, 200);
        assert!(one_shot.contains(r#""seed":"1304","afkX":-184,"afkZ":480"#));
        assert!(one_shot.contains(r#""targetX":8,"targetZ":8"#));

        let mut jobs = LoopbackJobs::new(1);
        let start = format!("job={JOB}&{query}");
        assert_eq!(jobs.start(&start).0, 200);
        let first_query = format!("job={JOB}&offset=0");
        let first = jobs.batch(&first_query);
        assert_eq!(first.0, 200);
        assert!(first.1.contains(r#""targetX":8,"targetZ":8"#));
        assert_eq!(jobs.batch(&first_query), first);
        let (_, second) = jobs.batch(&format!("job={JOB}&offset=1"));
        let (_, last) = jobs.batch(&format!("job={JOB}&offset=2"));
        assert!(last.contains(r#""nextSeed":null"#));
        let confirmed = [&first.1, &second, &last]
            .into_iter()
            .map(|body| result_entries(body))
            .filter(|entries| !entries.is_empty())
            .collect::<Vec<_>>()
            .join(",");
        assert_eq!(confirmed, result_entries(&one_shot));
    }

    #[test]
    fn estimated_spawn_quad_and_signed_endpoint() {
        let (status, quad) = execute_search_query(
            "start_seed=54382&count=1&mode=quad&target=estimated_spawn&hut_radius=256",
        );
        assert_eq!(status, 200);
        assert!(quad.contains(r#""seed":"54382","afkX":-68,"afkZ":380"#));
        assert!(quad.contains(r#""targetX":120,"targetZ":8"#));

        let mut jobs = LoopbackJobs::new(1);
        let start = format!(
            "job={JOB}&start_seed={}&count=1&target=estimated_spawn",
            i64::MAX
        );
        assert_eq!(jobs.start(&start).0, 200);
        let query = format!("job={JOB}&offset=0");
        let final_batch = jobs.batch(&query);
        assert_eq!(final_batch.0, 200);
        assert!(final_batch
            .1
            .contains(r#""startSeed":"9223372036854775807""#));
        assert!(final_batch.1.contains(r#""scanned":1"#));
        assert!(final_batch.1.contains(r#""nextSeed":null"#));
        assert_eq!(jobs.batch(&query), final_batch);
    }

    #[test]
    fn estimated_spawn_rejects_custom_coordinates_and_unrepresentable_bounds() {
        for invalid in [
            "count=1&target=estimated_spwn",
            "count=1&target=estimated_spawn&target=custom",
            "count=1&target=estimated_spawn&target_x=1",
            "count=1&target=estimated_spawn&target_x=1&target_z=2",
            "count=1&target=estimated_spawn&spawn_radius=2147483000",
        ] {
            assert_eq!(execute_search_query(invalid).0, 400, "{invalid}");
        }
    }

    #[test]
    fn bundles_the_html_styles_and_all_javascript_modules() {
        let (content_type, html) = bundled_asset("/app/").unwrap();
        assert_eq!(content_type, "text/html; charset=utf-8");
        assert!(html.contains(r#"href="./styles.css""#));
        assert!(html.contains(r#"src="./app.js""#));

        let (content_type, script) = bundled_asset("/app/app.js").unwrap();
        assert_eq!(content_type, "text/javascript; charset=utf-8");
        assert!(script.contains(r#"from "./coordinate-plot.mjs""#));
        assert!(script.contains(r#"from "./search-runner.mjs""#));
        for module in ["coordinate-plot", "search-runner"] {
            assert_eq!(
                bundled_asset(&format!("/app/{module}.mjs")).unwrap().0,
                content_type
            );
        }
        assert_eq!(
            bundled_asset("/app/styles.css").unwrap().0,
            "text/css; charset=utf-8"
        );
        assert!(bundled_asset("/app/../Cargo.toml").is_none());
    }

    #[test]
    fn accepts_verified_java_versions_and_rejects_mismatched_biomes() {
        let query = "start_seed=257&count=1&mode=double&target_x=4000&target_z=3920&spawn_radius=16&center_biome=swamp";
        for version in ["1.21.1", "1.21.4"] {
            let (status, body) = execute_search_query(&format!("{query}&version={version}"));
            assert_eq!(status, 200, "{body}");
            assert!(body.contains(r#""seed":"257""#), "{body}");
        }
        for query in [
            "count=1&version=1.21.2",
            "count=1&version=1.21.1&center_biome=pale_garden",
        ] {
            assert_eq!(execute_search_query(query).0, 400, "{query}");
        }
        assert_eq!(
            execute_search_query("count=1&version=1.21.4&center_biome=pale_garden").0,
            200
        );
        let mut jobs = LoopbackJobs::new(1);
        assert_eq!(
            jobs.start(&format!("job={JOB}&{query}&version=1.21.1")).0,
            200
        );
        assert_eq!(
            jobs.start(&format!("job={JOB}&{query}&version=1.21.4")).0,
            409
        );
        let (status, body) = jobs.batch(&format!("job={JOB}&offset=0"));
        assert_eq!(status, 200, "{body}");
        assert!(body.contains(r#""seed":"257""#), "{body}");
    }

    #[test]
    fn loopback_retry_and_resume_match_the_uninterrupted_search() {
        let params = "mode=double&start_seed=0&count=10000&threads=2";
        let start = format!("job={JOB}&{params}");
        let mut jobs = LoopbackJobs::new(3000);
        assert_eq!(jobs.start(&start), (200, "{}".into()));

        let first_query = format!("job={JOB}&offset=0");
        let first = jobs.batch(&first_query);
        assert_eq!(first.0, 200);
        assert!(first.1.contains(r#""nextSeed":"3000""#));
        assert!(first.1.contains(r#""seed":"2120""#));
        assert_eq!(jobs.start(&start), (200, "{}".into()));
        assert_eq!(jobs.batch(&first_query), first);
        assert_eq!(jobs.start(&format!("{start}&center_biome=forest")).0, 409);
        assert_eq!(jobs.batch(&format!("job={JOB}&offset=6000")).0, 409);

        let mut results = vec![result_entries(&first.1).to_string()];
        for offset in [3000, 6000, 9000] {
            let (status, body) = jobs.batch(&format!("job={JOB}&offset={offset}"));
            assert_eq!(status, 200, "{body}");
            assert!(body.contains(&format!(r#""startSeed":"{offset}""#)));
            if !result_entries(&body).is_empty() {
                results.push(result_entries(&body).into());
            }
        }
        let (_, uninterrupted) = execute_search_query(params);
        assert_eq!(results.join(","), result_entries(&uninterrupted));
        assert_eq!(jobs.batch(&first_query).0, 409);
    }

    #[test]
    fn final_batch_replays_at_signed_seed_limit() {
        let mut jobs = LoopbackJobs::new(2);
        let start = format!("job={JOB}&start_seed={}&count=3", i64::MAX - 2);
        assert_eq!(jobs.start(&start).0, 200);
        let (_, first) = jobs.batch(&format!("job={JOB}&offset=0"));
        assert!(first.contains(&format!(r#""nextSeed":"{}""#, i64::MAX)));
        let final_query = format!("job={JOB}&offset=2");
        let final_batch = jobs.batch(&final_query);
        assert_eq!(final_batch.0, 200);
        assert!(final_batch
            .1
            .contains(&format!(r#""startSeed":"{}""#, i64::MAX)));
        assert!(final_batch.1.contains(r#""scanned":3"#));
        assert!(final_batch.1.contains(r#""nextSeed":null"#));
        assert_eq!(jobs.batch(&final_query), final_batch);
        assert_eq!(jobs.batch(&format!("job={JOB}&offset=3")).0, 409);
    }

    #[test]
    fn validates_job_requests_and_rejects_replaced_jobs() {
        let mut jobs = LoopbackJobs::new(2);
        assert_eq!(jobs.start("job=invalid&count=1").0, 400);
        assert_eq!(jobs.start(&format!("job={JOB}&count=0")).0, 400);
        assert_eq!(jobs.batch(&format!("job={JOB}&offset=-1")).0, 400);
        assert_eq!(jobs.batch(&format!("job={JOB}&offset=0")).0, 409);
        assert_eq!(jobs.start(&format!("job={JOB}&count=1")).0, 200);
        let replacement = "11111111111111111111111111111111";
        assert_eq!(jobs.start(&format!("job={replacement}&count=1")).0, 200);
        assert_eq!(jobs.batch(&format!("job={JOB}&offset=0")).0, 409);
    }

    fn result_entries(body: &str) -> &str {
        body.split_once(r#""results":["#)
            .unwrap()
            .1
            .strip_suffix("]}")
            .unwrap()
    }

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

    #[test]
    fn village_count_api_rejects_incomplete_or_invalid_pairs() {
        for suffix in [
            "min_villages=1",
            "village_radius=480",
            "min_villages=&village_radius=480",
            "min_villages=1&village_radius=",
            "min_villages=1&min_villages=2&village_radius=480",
            "min_villages=1&%6din_villages=257&village_radius=480",
            "min_villages=1&village_radius=480&village_radius=480",
            "min_villages=0&village_radius=480",
            "min_villages=257&village_radius=480",
            "min_villages=1&village_radius=0",
            "min_villages=1&village_radius=4097",
            "min_villages=1&village_radius=480.5",
            "min_villages=1&village_radius=512&target_x=2147483500&target_z=0&spawn_radius=1&hut_radius=1",
        ] {
            let query = format!("count=1&{suffix}");
            assert_eq!(execute_search_query(&query).0, 400, "{query}");
            let mut jobs = LoopbackJobs::new(1);
            assert_eq!(jobs.start(&format!("job={JOB}&{query}")).0, 400, "{query}");
        }
    }

    #[test]
    fn village_count_api_matches_exact_boundaries_and_jobs() {
        for version in ["1.21.1", "1.21.4"] {
            let base = format!(
                "count=1&start_seed=2120&mode=double&target_x=24&target_z=-280&min_villages=1&version={version}"
            );
            for (radius, matched) in [(479, false), (480, true)] {
                let query = format!("{base}&village_radius={radius}");
                let (status, one_shot) = execute_search_query(&query);
                assert_eq!(status, 200, "{one_shot}");
                assert_eq!(!result_entries(&one_shot).is_empty(), matched, "{query}");
                let mut jobs = LoopbackJobs::new(1);
                assert_eq!(jobs.start(&format!("job={JOB}&{query}")).0, 200);
                let (status, batch) = jobs.batch(&format!("job={JOB}&offset=0"));
                assert_eq!(status, 200);
                assert_eq!(result_entries(&batch), result_entries(&one_shot));
            }
            let nether_base = format!(
                "count=1&start_seed=257&mode=double&target_x=500&target_z=490&target_dimension=nether&spawn_radius=16&min_villages=1&version={version}"
            );
            for (radius, matched) in [(903, false), (904, true)] {
                let query = format!("{nether_base}&village_radius={radius}");
                let (status, one_shot) = execute_search_query(&query);
                assert_eq!(status, 200, "{one_shot}");
                assert_eq!(!result_entries(&one_shot).is_empty(), matched, "{query}");
            }
        }
    }

    #[test]
    fn biome_diversity_api_rejects_incomplete_or_invalid_pairs() {
        for suffix in [
            "min_biomes=2",
            "biome_diversity_radius=64",
            "min_biomes=&biome_diversity_radius=64",
            "min_biomes=2&biome_diversity_radius=",
            "min_biomes=2&min_biomes=3&biome_diversity_radius=64",
            "min_biomes=2&%6din_biomes=3&biome_diversity_radius=64",
            "min_biomes=1&biome_diversity_radius=64",
            "min_biomes=33&biome_diversity_radius=64",
            "min_biomes=2&biome_diversity_radius=0",
            "min_biomes=2&biome_diversity_radius=129",
            "min_biomes=2&biome_diversity_radius=64.5",
            "min_biomes=2&biome_diversity_radius=85&target_x=-2147483640&target_z=0&spawn_radius=1&hut_radius=1",
        ] {
            let query = format!("count=1&{suffix}");
            assert_eq!(execute_search_query(&query).0, 400, "{query}");
            let mut jobs = LoopbackJobs::new(1);
            assert_eq!(jobs.start(&format!("job={JOB}&{query}")).0, 400, "{query}");
        }
    }

    #[test]
    fn biome_diversity_api_matches_fixed_and_nether_targets_and_jobs() {
        for version in ["1.21.1", "1.21.4"] {
            let base = format!(
                "count=1&start_seed=257&mode=double&target_x=500&target_z=490&target_dimension=nether&spawn_radius=16&version={version}"
            );
            // At (4000, 3920) seed 257 is inside swamp: r=1 has 1 biome (fails min_biomes=2); r=85 has swamp+plains+more (passes min_biomes=2).
            for (radius, matched) in [(1, false), (85, true)] {
                let query = format!("{base}&min_biomes=2&biome_diversity_radius={radius}");
                let (status, one_shot) = execute_search_query(&query);
                assert_eq!(status, 200, "{one_shot}");
                assert_eq!(!result_entries(&one_shot).is_empty(), matched, "{query}");
                let mut jobs = LoopbackJobs::new(1);
                assert_eq!(jobs.start(&format!("job={JOB}&{query}")).0, 200);
                let (status, batch) = jobs.batch(&format!("job={JOB}&offset=0"));
                assert_eq!(status, 200);
                assert_eq!(result_entries(&batch), result_entries(&one_shot));
            }
        }
    }

    #[test]
    fn structure_count_api_rejects_incomplete_unsupported_or_invalid_triples() {
        for suffix in [
            "structure=igloo",
            "structure=igloo&min_structures=1",
            "structure=igloo&structure_radius=1914",
            "min_structures=1&structure_radius=1914",
            "structure=&min_structures=1&structure_radius=1914",
            "structure=desert_pyramid&min_structures=1&structure_radius=1024",
            "structure=jungle_pyramid&min_structures=1&structure_radius=1024",
            "structure=igloo&structure=village&min_structures=1&structure_radius=1024",
            "structure=igloo&min_structures=1&min_structures=2&structure_radius=1024",
            "structure=igloo&min_structures=1&%73tructure_radius=1024",
            "structure=igloo&min_structures=0&structure_radius=1024",
            "structure=igloo&min_structures=257&structure_radius=1024",
            "structure=igloo&min_structures=1&structure_radius=0",
            "structure=igloo&min_structures=1&structure_radius=4097",
            "structure=igloo&min_structures=1&structure_radius=1913.5",
            "structure=pillager_outpost&min_structures=1&structure_radius=1&target_x=2147483136&target_z=0&spawn_radius=1&hut_radius=1",
        ] {
            let query = format!("count=1&{suffix}");
            assert_eq!(execute_search_query(&query).0, 400, "{query}");
            let mut jobs = LoopbackJobs::new(1);
            assert_eq!(jobs.start(&format!("job={JOB}&{query}")).0, 400, "{query}");
        }
    }

    #[test]
    fn structure_count_api_matches_igloo_and_outpost_boundaries_and_jobs() {
        for version in ["1.21.1", "1.21.4"] {
            // Seed 2120 origin double + igloo boundary (1913 vs 1914) and outpost boundary (1432 vs 1433)
            for (structure, r_miss, r_hit) in
                [("igloo", 1913, 1914), ("pillager_outpost", 1432, 1433)]
            {
                for (radius, matched) in [(r_miss, false), (r_hit, true)] {
                    let query = format!(
                        "count=1&start_seed=2120&mode=double&structure={structure}&min_structures=1&structure_radius={radius}&version={version}"
                    );
                    let (status, one_shot) = execute_search_query(&query);
                    assert_eq!(status, 200, "{one_shot}");
                    assert_eq!(!result_entries(&one_shot).is_empty(), matched, "{query}");
                    let mut jobs = LoopbackJobs::new(1);
                    assert_eq!(jobs.start(&format!("job={JOB}&{query}")).0, 200);
                    let (status, batch) = jobs.batch(&format!("job={JOB}&offset=0"));
                    assert_eq!(status, 200);
                    assert_eq!(result_entries(&batch), result_entries(&one_shot));
                }
            }
            // Seed 257 Nether projection + pillager_outpost boundary (388 vs 389) composed with village filter
            let nether_base = format!(
                "count=1&start_seed=257&mode=double&target_x=500&target_z=490&target_dimension=nether&spawn_radius=16&min_villages=1&village_radius=904&structure=pillager_outpost&min_structures=1&version={version}"
            );
            for (radius, matched) in [(388, false), (389, true)] {
                let query = format!("{nether_base}&structure_radius={radius}");
                let (status, one_shot) = execute_search_query(&query);
                assert_eq!(status, 200, "{one_shot}");
                assert_eq!(!result_entries(&one_shot).is_empty(), matched, "{query}");
            }
        }
    }

    #[test]
    fn structure_cluster_api_matches_boundaries_and_rejects_invalid_params() {
        for version in ["1.21.1", "1.21.4"] {
            for (query_suffix, matched) in [
                (
                    "cluster_structure=village&cluster_count=2&cluster_radius=272&cluster_search_radius=1601",
                    false,
                ),
                (
                    "cluster_structure=village&cluster_count=2&cluster_radius=273&cluster_search_radius=1600",
                    false,
                ),
                (
                    "cluster_structure=village&cluster_count=2&cluster_radius=273&cluster_search_radius=1601",
                    true,
                ),
                (
                    "cluster_structure=pillager_outpost&cluster_count=2&cluster_radius=329&cluster_search_radius=1500",
                    false,
                ),
                (
                    "cluster_structure=pillager_outpost&cluster_count=2&cluster_radius=330&cluster_search_radius=1500",
                    true,
                ),
            ] {
                let query =
                    format!("count=1&start_seed=2120&mode=double&version={version}&{query_suffix}");
                let (status, one_shot) = execute_search_query(&query);
                assert_eq!(status, 200, "{one_shot}");
                assert_eq!(!result_entries(&one_shot).is_empty(), matched, "{query}");
                let mut jobs = LoopbackJobs::new(1);
                assert_eq!(jobs.start(&format!("job={JOB}&{query}")).0, 200);
                let (status, batch) = jobs.batch(&format!("job={JOB}&offset=0"));
                assert_eq!(status, 200);
                assert_eq!(result_entries(&batch), result_entries(&one_shot));
            }
        }

        let mut jobs = LoopbackJobs::new(10);
        for invalid in [
            "count=1&mode=double&cluster_structure=village",
            "count=1&mode=double&cluster_structure=village&cluster_count=2&cluster_radius=273",
            "count=1&mode=double&cluster_structure=desert_pyramid&cluster_count=2&cluster_radius=273&cluster_search_radius=1601",
            "count=1&mode=double&cluster_structure=village&cluster_count=1&cluster_radius=273&cluster_search_radius=1601",
            "count=1&mode=double&cluster_structure=village&cluster_count=33&cluster_radius=273&cluster_search_radius=1601",
            "count=1&mode=double&cluster_structure=village&cluster_count=2&cluster_radius=0&cluster_search_radius=1601",
            "count=1&mode=double&cluster_structure=village&cluster_count=2&cluster_radius=273&cluster_search_radius=4097",
            "count=1&mode=double&target_x=2147483136&target_z=0&spawn_radius=1&hut_radius=1&cluster_structure=pillager_outpost&cluster_count=2&cluster_radius=256&cluster_search_radius=1",
        ] {
            assert_eq!(execute_search_query(invalid).0, 400, "{invalid}");
            assert_eq!(jobs.start(&format!("job={JOB}&{invalid}")).0, 400, "{invalid}");
        }
    }

    #[test]
    fn biomes_api_returns_exact_grid_bytes_and_validates_inputs() {
        use crate::biome::{BiomeMapRequest, BiomeOracle, JavaVersion};

        for (version_str, version) in [
            ("1.21.1", JavaVersion::V1_21_1),
            ("1.21.4", JavaVersion::V1_21_4),
        ] {
            let seed = -9_007_199_254_754_573_i64;
            let query =
                format!("seed={seed}&version={version_str}&scale=4&x=-16&z=-12&width=24&height=20");
            let (status, content_type, body) = execute_biomes_query(&query);
            assert_eq!(status, 200);
            assert_eq!(content_type, "application/octet-stream");
            let mut oracle = BiomeOracle::for_java_version(version);
            let expected =
                oracle.sample_biome_grid(seed, BiomeMapRequest::new(4, -16, -12, 24, 20).unwrap());
            assert_eq!(body, expected);
        }

        // Version difference on seed 257 (-4320, -11200) -> dark_forest (1.21.1) vs pale_garden (1.21.4)
        let (s1, _, b1) = execute_biomes_query(
            "seed=%2B257&version=1.21.1&scale=1&x=-4320&z=-11200&width=1&height=1",
        );
        let (s4, _, b4) = execute_biomes_query(
            "seed=%2B257&version=1.21.4&scale=1&x=-4320&z=-11200&width=1&height=1",
        );
        assert_eq!((s1, s4), (200, 200));
        assert_ne!(b1, b4);

        for invalid in [
            "x=0&z=0&width=8&height=8",
            "seed=0&x=0&z=0&width=8",
            "seed=0&scale=8&x=0&z=0&width=8&height=8",
            "seed=0&scale=4&x=0&z=0&width=0&height=8",
            "seed=0&scale=4&x=0&z=0&width=257&height=8",
            "seed=0&version=1.20&scale=4&x=0&z=0&width=8&height=8",
            "seed=0&scale=64&x=40000000&z=0&width=8&height=8",
            "seed=0&seed=1&scale=4&x=0&z=0&width=8&height=8",
            "seed=0&%73cale=4&x=0&z=0&width=8&height=8",
        ] {
            let (status, content_type, _) = execute_biomes_query(invalid);
            assert_eq!(status, 400, "{invalid}");
            assert_eq!(content_type, "application/json", "{invalid}");
        }
    }

    #[test]
    fn structures_api_returns_verified_pins_and_validates_inputs() {
        let (status, body) = execute_structures_query(
            "seed=-9007199254754573&version=1.21.4&min_x=800&max_x=900&min_z=-900&max_z=-800&structures=pillager_outpost",
        );
        assert_eq!(status, 200, "{body}");
        assert_eq!(
            body,
            r#"{"seed":"-9007199254754573","version":"1.21.4","structures":[{"kind":"pillager_outpost","x":856,"z":-856}]}"#
        );

        let (status_enc, body_enc) = execute_structures_query(
            "seed=%2B257&version=1.21.1&min_x=4000&max_x=4500&min_z=4000&max_z=4500&structures=village%2Cpillager_outpost",
        );
        assert_eq!(status_enc, 200, "{body_enc}");
        assert!(
            body_enc.contains(r#"{"kind":"pillager_outpost","x":4232,"z":4232}"#),
            "{body_enc}"
        );

        // Omitting `structures` defaults to all verified structures.
        let (status_all, body_all) =
            execute_structures_query("seed=2120&min_x=-1500&max_x=1500&min_z=-1500&max_z=1500");
        assert_eq!(status_all, 200, "{body_all}");
        assert!(body_all.contains(r#""kind":"village""#), "{body_all}");
        assert!(
            body_all.contains(r#""kind":"pillager_outpost""#),
            "{body_all}"
        );

        for invalid in [
            "min_x=0&max_x=100&min_z=0&max_z=100",
            "seed=0&min_x=100&max_x=50&min_z=0&max_z=100",
            "seed=0&min_x=0&max_x=16385&min_z=0&max_z=100",
            "seed=0&min_x=0&max_x=100&min_z=0&max_z=100&structures=",
            "seed=0&min_x=0&max_x=100&min_z=0&max_z=100&structures=desert_pyramid",
            "seed=0&min_x=0&max_x=100&min_z=0&max_z=100&structures=village,village",
            "seed=0&min_x=0&max_x=100&min_z=0&max_z=100&structures=village,",
            "seed=0&version=1.20&min_x=0&max_x=100&min_z=0&max_z=100",
            "seed=0&min_x=0&max_x=100&min_z=0&max_z=100&%73tructures=village",
            "seed=0&min_x=2147483000&max_x=2147483600&min_z=0&max_z=100",
        ] {
            let (status, _) = execute_structures_query(invalid);
            assert_eq!(status, 400, "{invalid}");
        }
    }

    #[test]
    fn afk_farm_api() {
        let q = r#"mode=general&start_seed=162&count=1&conditions_v1=[{"kind":"afk_farm","requirements":[{"structure":"monument","count":2}],"radius":1024,"afk_radius":128}]"#;
        let mut jobs = LoopbackJobs::new(10);
        assert_eq!(execute_search_query(q).0, 200);
        assert_eq!(jobs.start(&format!("job={JOB}&{q}")).0, 200);
        assert!(jobs
            .batch(&format!("job={JOB}&offset=0"))
            .1
            .contains(r#""seed":"162""#));
        let invalid = q.replace("128", "129");
        assert_eq!(execute_search_query(&invalid).0, 400);
        assert_eq!(jobs.start(&format!("job={JOB}&{invalid}")).0, 400);
    }
    #[test]
    fn slime_cluster_api_search_jobs_and_inspect() {
        use crate::slime::{inspect_slime_cluster, SlimeClusterFilter};

        let seed = 0_i64;
        let probe = SlimeClusterFilter::new(4, 128, 128).unwrap();
        let insp = inspect_slime_cluster(seed, 0.0, 0.0, &probe);
        let measured = insp.measured_radius.unwrap();
        let pass_r = measured.ceil() as u16;
        let fail_r = pass_r - 1;

        let pass_q = format!(
            r#"mode=general&start_seed={seed}&count=1&conditions_v1=[{{"kind":"slime_cluster","minimum":4,"radius":128,"cluster_radius":{pass_r}}}]"#
        );
        let fail_q = format!(
            r#"mode=general&start_seed={seed}&count=1&conditions_v1=[{{"kind":"slime_cluster","minimum":4,"radius":128,"cluster_radius":{fail_r}}}]"#
        );
        let nether_q = r#"mode=general&start_seed=0&count=1&conditions_v1=[{"kind":"slime_cluster","dimension":"nether","minimum":4,"radius":128,"cluster_radius":64}]"#;

        let (status, body) = execute_search_query(&pass_q);
        assert_eq!(status, 200, "{body}");
        assert!(body.contains(r#""seed":"0""#), "{body}");

        let (status, body) = execute_search_query(&fail_q);
        assert_eq!(status, 200, "{body}");
        assert!(body.contains(r#""results":[]"#), "{body}");

        let (status, body) = execute_search_query(nether_q);
        assert_eq!(status, 400, "{body}");
        assert!(body.contains("slime chunks require overworld"), "{body}");

        let mut jobs = LoopbackJobs::new(10);
        let (start_status, start_body) = jobs.start(&format!("job={JOB}&{pass_q}"));
        assert_eq!(start_status, 200, "{start_body}");
        let (batch_status, batch_body) = jobs.batch(&format!("job={JOB}&offset=0"));
        assert_eq!(batch_status, 200, "{batch_body}");
        assert!(batch_body.contains(r#""seed":"0""#), "{batch_body}");

        let parsed = super::parse_search(&pass_q).unwrap();
        let json = crate::recipe::inspect_seed(
            parsed.start_seed,
            parsed.version,
            parsed.mode,
            parsed.recipe,
            &parsed.rows,
        )
        .unwrap();
        assert!(json.contains(r#""kind":"slime_cluster""#), "{json}");
        assert!(json.contains(r#""passed":true"#), "{json}");
    }
}
