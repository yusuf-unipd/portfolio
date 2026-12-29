/*
  Line follower, new program, 2026

  For the car of our team from May 2024: Arduino Uno, L298N driver, DC motors on the left and on
  the right, five infrared sensors that only say black or white. Tested in the simulation on my
  website, not yet on the car:
  https://yusuf-unipd.github.io/portfolio/line.html

  Youssef Mohamed
*/

// Sensors from left to right. They read HIGH above the black line.
const byte SENSOR[5] = { A4, A1, A0, A2, A3 };
const int WEIGHT[5] = { 4, 2, 0, -2, -4 };

// L298N: enable, forward, backward
const byte RIGHT[3] = { 9, 2, 3 };
const byte LEFT[3] = { 10, 4, 5 };

// Settings
const float BASE_SPEED = 150;            // 0 to 255
const float KP = 30.0;                   // steer against the position
const float KD = 3.5;                    // steer against its change, so that the robot does not shake
const float FILTER = 0.1;                // for the change, because the position jumps in steps
const float LOST = 7.0;                  // position when no sensor sees the line
const unsigned long PERIOD = 5000;       // microseconds between two decisions

float position = 0;                      // of the line, from -4 (right) to 4 (left)
float slope = 0;                         // change of the position per second, filtered
unsigned long last = 0;

void drive(const byte motor[3], float speed) {
  digitalWrite(motor[1], speed >= 0 ? HIGH : LOW);
  digitalWrite(motor[2], speed >= 0 ? LOW : HIGH);
  int power = (int)(speed >= 0 ? speed : -speed);
  analogWrite(motor[0], power > 255 ? 255 : power);
}

void setup() {
  for (byte i = 0; i < 5; i++) pinMode(SENSOR[i], INPUT);
  for (byte i = 0; i < 3; i++) {
    pinMode(RIGHT[i], OUTPUT);
    pinMode(LEFT[i], OUTPUT);
  }
  last = micros();
}

void loop() {
  if (micros() - last < PERIOD) return;
  last += PERIOD;

  int sum = 0;
  int count = 0;
  for (byte i = 0; i < 5; i++) {
    if (digitalRead(SENSOR[i]) == HIGH) {
      sum += WEIGHT[i];
      count++;
    }
  }

  float before = position;
  if (count == 0) {                      // line lost: turn to the side where it was
    if (position > 0) position = LOST;
    else if (position < 0) position = -LOST;
  } else if (count < 4) {
    position = (float)sum / count;
  }                                      // four or five sensors: a crossing, keep the direction

  slope += FILTER * ((position - before) / (PERIOD / 1000000.0) - slope);
  float turn = KP * position + KD * slope;
  drive(RIGHT, BASE_SPEED + turn);
  drive(LEFT, BASE_SPEED - turn);
}
