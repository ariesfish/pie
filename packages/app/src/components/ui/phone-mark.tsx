import { View } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";
import { useUnistyles } from "react-native-unistyles";

/** A small π over a pair of hills. Drawing at both sizes keeps the mark sharp. */
export function PhoneMark({ small = false }: { small?: boolean }) {
	const {
		theme: { colors },
	} = useUnistyles();
	const size = small ? 30 : 76;
	return (
		<View accessible={false}>
			<Svg width={size} height={size} viewBox="0 0 80 80">
				<Circle cx="40" cy="40" r="40" fill={colors.phoneMist} />
				<Circle cx="56" cy="17" r="8" fill={colors.surface0} />
				<Path d="M1 49 Q18 30 37 45 T79 48 A40 40 0 0 1 1 49" fill={colors.phoneTint} opacity={0.22} />
				<Path d="M4 57 Q25 67 45 51 T80 39 A40 40 0 0 1 4 57" fill={colors.phoneTint} opacity={0.46} />
				<Path d="M8 64 Q21 56 42 62 T73 62 A40 40 0 0 1 8 64" fill={colors.phoneTint} />
				<Path
					d="M21 32 Q23 27 31 27 H59 M34 28 Q34 46 28 52 M48 28 V46 Q48 55 57 50"
					stroke={colors.phoneTint}
					strokeWidth="6"
					strokeLinecap="round"
					fill="none"
				/>
			</Svg>
		</View>
	);
}
