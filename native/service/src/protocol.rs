//! Messages between the app and the helper. The service passes them on without reading them.
//! Every message is a little-endian `u32` with the length of the rest, then a kind byte and the
//! fields of that kind (see docs/04-protocol.md, "The app and the service").
#![cfg_attr(not(windows), allow(dead_code))]

use std::io::{self, Read, Write};

/// No command is longer: a longer length means that the stream is broken.
pub const MAX_COMMAND: usize = 64;

/// A part of the virtual desktop, in physical pixels.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

/// App -> helper. Coordinates are virtual-desktop pixels, as for the addon.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Command {
    Move {
        x: i32,
        y: i32,
    },
    /// DOM numbering: 0 left, 1 middle, 2 right, 3 back, 4 forward.
    Button {
        button: u8,
        down: bool,
        x: i32,
        y: i32,
    },
    Wheel {
        dx: i32,
        dy: i32,
    },
    /// `KeyboardEvent.code`.
    Key {
        code: String,
        down: bool,
    },
    /// The monitor the teacher sees, for the pictures of a secure desktop; None: no pictures.
    Watch(Option<Rect>),
}

const MOVE: u8 = 1;
const BUTTON: u8 = 2;
const WHEEL: u8 = 3;
const KEY: u8 = 4;
const WATCH: u8 = 5;

/// Helper -> app: ready for commands.
const READY: u8 = 1;
/// Helper -> app: a picture of the secure desktop (u32 width, u32 height, BGRA rows top down).
const FRAME: u8 = 2;
/// Helper -> app: what the input desktop is now (u8, `Desktop`).
const DESKTOP: u8 = 3;
/// Helper -> app: the student pressed the disconnect hotkey on a secure desktop.
const STOP: u8 = 4;

/// The desktop that gets the input.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Desktop {
    Usual = 0,
    /// The service passes the input there and sends pictures of it.
    UacPrompt = 1,
    /// The lock screen or the Ctrl+Alt+Del screen: only the student uses it.
    OtherSecure = 2,
}

fn i32_at(body: &[u8], at: usize) -> Option<i32> {
    Some(i32::from_le_bytes(body.get(at..at + 4)?.try_into().ok()?))
}

/// None for an unknown or malformed command: it is skipped.
pub fn parse_command(body: &[u8]) -> Option<Command> {
    let (&kind, fields) = body.split_first()?;
    let int = |at| i32_at(fields, at);
    let exact = |len: usize| (fields.len() == len).then_some(());
    match kind {
        MOVE => {
            exact(8)?;
            Some(Command::Move {
                x: int(0)?,
                y: int(4)?,
            })
        }
        BUTTON => {
            exact(10)?;
            let button = fields[0];
            (button <= 4).then_some(())?;
            Some(Command::Button {
                button,
                down: fields[1] != 0,
                x: int(2)?,
                y: int(6)?,
            })
        }
        WHEEL => {
            exact(8)?;
            Some(Command::Wheel {
                dx: int(0)?,
                dy: int(4)?,
            })
        }
        KEY => {
            let (&down, code) = fields.split_first()?;
            let code = std::str::from_utf8(code).ok()?;
            (!code.is_empty() && code.len() <= 32).then_some(())?;
            Some(Command::Key {
                code: code.to_string(),
                down: down != 0,
            })
        }
        WATCH => {
            exact(16)?;
            let rect = Rect {
                x: int(0)?,
                y: int(4)?,
                width: int(8)?,
                height: int(12)?,
            };
            Some(Command::Watch(
                (rect.width > 0 && rect.height > 0).then_some(rect),
            ))
        }
        _ => None,
    }
}

/// Ok(None) at the end of the stream. Unknown commands come back as Ok(Some(None)).
pub fn read_command(input: &mut impl Read) -> io::Result<Option<Option<Command>>> {
    let mut length = [0u8; 4];
    match input.read_exact(&mut length) {
        Ok(()) => {}
        Err(err) if err.kind() == io::ErrorKind::UnexpectedEof => return Ok(None),
        Err(err) => return Err(err),
    }
    let length = u32::from_le_bytes(length) as usize;
    if length == 0 || length > MAX_COMMAND {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "broken stream"));
    }
    let mut body = [0u8; MAX_COMMAND];
    input.read_exact(&mut body[..length])?;
    Ok(Some(parse_command(&body[..length])))
}

pub fn write_ready(output: &mut impl Write) -> io::Result<()> {
    output.write_all(&1u32.to_le_bytes())?;
    output.write_all(&[READY])?;
    output.flush()
}

pub fn write_stop(output: &mut impl Write) -> io::Result<()> {
    output.write_all(&1u32.to_le_bytes())?;
    output.write_all(&[STOP])?;
    output.flush()
}

pub fn write_desktop(output: &mut impl Write, desktop: Desktop) -> io::Result<()> {
    output.write_all(&2u32.to_le_bytes())?;
    output.write_all(&[DESKTOP, desktop as u8])?;
    output.flush()
}

pub fn write_frame(
    output: &mut impl Write,
    width: u32,
    height: u32,
    bgra: &[u8],
) -> io::Result<()> {
    let length = u32::try_from(1 + 8 + bgra.len())
        .map_err(|_| io::Error::new(io::ErrorKind::InvalidInput, "picture too large"))?;
    output.write_all(&length.to_le_bytes())?;
    output.write_all(&[FRAME])?;
    output.write_all(&width.to_le_bytes())?;
    output.write_all(&height.to_le_bytes())?;
    output.write_all(bgra)?;
    output.flush()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn message(kind: u8, fields: &[u8]) -> Vec<u8> {
        let mut out = ((fields.len() + 1) as u32).to_le_bytes().to_vec();
        out.push(kind);
        out.extend_from_slice(fields);
        out
    }

    fn ints(values: &[i32]) -> Vec<u8> {
        values.iter().flat_map(|v| v.to_le_bytes()).collect()
    }

    #[test]
    fn reads_every_command() {
        let mut stream = Vec::new();
        stream.extend(message(MOVE, &ints(&[-1920, 1079])));
        let mut button = vec![2, 1];
        button.extend(ints(&[10, 20]));
        stream.extend(message(BUTTON, &button));
        stream.extend(message(WHEEL, &ints(&[0, -120])));
        stream.extend(message(KEY, b"\x00KeyA"));
        stream.extend(message(WATCH, &ints(&[0, 0, 1920, 1080])));
        stream.extend(message(WATCH, &ints(&[0, 0, 0, 0])));
        let mut input = stream.as_slice();
        let mut commands = Vec::new();
        while let Some(command) = read_command(&mut input).unwrap() {
            commands.push(command.unwrap());
        }
        assert_eq!(
            commands,
            [
                Command::Move { x: -1920, y: 1079 },
                Command::Button {
                    button: 2,
                    down: true,
                    x: 10,
                    y: 20
                },
                Command::Wheel { dx: 0, dy: -120 },
                Command::Key {
                    code: "KeyA".into(),
                    down: false
                },
                Command::Watch(Some(Rect {
                    x: 0,
                    y: 0,
                    width: 1920,
                    height: 1080
                })),
                Command::Watch(None),
            ]
        );
    }

    #[test]
    fn skips_what_it_does_not_know() {
        assert_eq!(parse_command(&[99, 1, 2]), None);
        assert_eq!(parse_command(&[MOVE, 1, 2]), None);
        assert_eq!(parse_command(&[BUTTON, 5, 1, 0, 0, 0, 0, 0, 0, 0, 0]), None);
        assert_eq!(parse_command(&[KEY, 1]), None);
        assert_eq!(parse_command(&[KEY, 1, 0xFF]), None);
        assert_eq!(parse_command(&[]), None);
    }

    #[test]
    fn a_broken_stream_ends_the_connection() {
        let mut input: &[u8] = &1000u32.to_le_bytes();
        assert!(read_command(&mut input).is_err());
        let mut input: &[u8] = &[5, 0, 0, 0, MOVE];
        assert!(read_command(&mut input).is_err());
        let mut input: &[u8] = &[];
        assert!(read_command(&mut input).unwrap().is_none());
    }

    #[test]
    fn writes_frames() {
        let mut out = Vec::new();
        write_ready(&mut out).unwrap();
        write_frame(&mut out, 2, 1, &[1, 2, 3, 255, 4, 5, 6, 255]).unwrap();
        write_desktop(&mut out, Desktop::OtherSecure).unwrap();
        write_stop(&mut out).unwrap();
        assert_eq!(&out[..5], &[1, 0, 0, 0, READY]);
        assert_eq!(&out[5..10], &[17, 0, 0, 0, FRAME]);
        assert_eq!(&out[10..18], &[2, 0, 0, 0, 1, 0, 0, 0]);
        assert_eq!(&out[26..32], &[2, 0, 0, 0, DESKTOP, 2]);
        assert_eq!(&out[32..], &[1, 0, 0, 0, STOP]);
    }
}
